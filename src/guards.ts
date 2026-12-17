import { isDeepStrictEqual } from 'node:util';

export interface GuardPolicy {
  maxTimeoutMs?: number;
  maxChangedLines?: number;
}

export interface Violation {
  rule: string;
  file: string;
  line?: number;
  detail: string;
}

type Files = Readonly<Record<string, string>>;
interface Patch {
  diff: string;
  baseFiles: Files;
  candidateFiles: Files;
  policy?: GuardPolicy;
}

type Reject = (rule: string, file: string, detail: string, line?: number) => void;

export function protectedPath(file: string) {
  return /(?:^|\/)(?:\.github|node_modules|runs|ledger)(?:\/|$)/i.test(file)
    || /(?:^|\/)(?:src\/guards\.ts|flakeledger\.json|fixture\/manifest\.json|sonar-project\.properties|\.sonarcloud\.properties|\.npmrc|npm-shrinkwrap\.json|[^/]*\.lockb?|[^/]*-lock\.(?:json|yaml|yml))$/i.test(file)
    || /(?:^|\/)(?:\.?(?:mocha|jest|ava|tap|nyc)rc|(?:jest|vitest|mocha|playwright|cypress|karma|ava|node[-.]test|test(?:-runner)?)\.config|\.tap|\.node-test)(?:\.[^/]*)?$/i.test(file);
}

function parseDiff(diff: string, reject: Reject) {
  const files = new Map<string, { added: string[]; removed: string[]; lines: number[]; created: boolean }>();
  let created = false;
  let changed = 0;
  let file = '';
  let line = 0;
  let oldLeft = 0;
  let newLeft = 0;

  function touch(raw: string, prefix = false) {
    // Reject ambiguous Git C escapes rather than interpreting them as safe paths.
    let path = raw.split('\t')[0]!.replace(/^"(.*)"$/, '$1');
    if (path === '/dev/null' && prefix) return '';
    if (prefix) path = path.replace(/^[ab]\//, '');
    if (!path || /[\\:\0]|^\/|(?:^|\/)\.\.(?:\/|$)/.test(path)) {
      reject('unsafe-path', path, 'Non-relative, escaped or traversing path');
    }
    path = path.split('/').filter(part => part && part !== '.').join('/');
    if (!files.has(path) && protectedPath(path)) reject('protected-path', path, 'Protected file');
    if (!files.has(path)) files.set(path, { added: [], removed: [], lines: [], created: false });
    return path;
  }

  for (const row of diff.split(/\r?\n/)) {
    if (oldLeft || newLeft) {
      if (row.startsWith('\\ No newline')) continue;
      if (row.startsWith('+') && newLeft) {
        files.get(file)!.added.push(row.slice(1));
        files.get(file)!.lines.push(line++);
        newLeft--;
        changed++;
      } else if (row.startsWith('-') && oldLeft) {
        files.get(file)!.removed.push(row.slice(1));
        oldLeft--;
        changed++;
      } else if (row.startsWith(' ') && oldLeft && newLeft) {
        oldLeft--;
        newLeft--;
        line++;
      } else {
        reject('invalid-diff', file, 'Unexpected hunk content');
        oldLeft = newLeft = 0;
      }
      continue;
    }
    if (!row || row.startsWith('\\ No newline')) continue;
    const header = /^diff --git ("[^"]*"|a\/.*?|\S+) ("[^"]*"|b\/.*|\S+)$/.exec(row);
    const hunk = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(row);
    if (header) {
      created = false;
      touch(header[1]!, true);
      file = touch(header[2]!, true);
    } else if (row.startsWith('--- ') || row.startsWith('+++ ')) {
      const target = touch(row.slice(4), true);
      if (row.startsWith('--- ')) created = !target;
      else if (created && target) files.get(target)!.created = true;
      file = target || file;
    } else if (/^(?:rename|copy) (?:from|to) /.test(row)) {
      file = touch(row.replace(/^(?:rename|copy) (?:from|to) /, ''));
    } else if (hunk && file) {
      oldLeft = Number(hunk[1] ?? 1);
      line = Number(hunk[2]);
      newLeft = Number(hunk[3] ?? 1);
    } else if (/^(?:.*mode |index .* )120000$/.test(row)) {
      reject('symlink', file, 'Symlink mode 120000');
    } else if (!/^(?:index |(?:new|old|deleted) (?:file )?mode |(?:dis)?similarity index )/.test(row)) {
      reject('invalid-diff', file, 'Unsupported diff record');
    }
  }
  if (oldLeft || newLeft) reject('invalid-diff', file, 'Incomplete hunk');
  return { files, changed };
}

// Keep separators so stripping comments cannot join unrelated identifiers.
function code(text: string) {
  return text.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\/|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`/g, (token: string, offset: number) => {
    const lines = token.replace(/[^\n]/g, ' ');
    if (token.startsWith('/')) return lines;
    // Preserve quoted option keys; other strings must not disappear from expressions.
    const key = token.slice(1, -1);
    if (/^(?:timeout|timeoutMs|skip|todo)$/.test(key) && /^\s*:/.test(text.slice(offset + token.length))) return ` ${key} `;
    return '#' + lines.slice(1);
  });
}

export function testInventory(source: string) {
  const text = code(source);
  const names = new Set(['assert']);
  // Locate imports in masked code, then inspect the original module specifier.
  for (const match of text.matchAll(/\bimport\s*(?:[\w$]+\s*,\s*)?\{([^{}]*)\}\s*from\s*#/g)) {
    const specifier = source.slice(match.index + match[0].length - 1);
    if (!/^(['"])node:assert(?:\/strict)?\1/.test(specifier)) continue;
    for (const binding of match[1]!.split(',')) {
      const local = binding.trim().split(/\s+as\s+/).at(-1);
      if (local) names.add(local);
    }
  }
  const counts = inventory(text);
  for (const call of text.matchAll(/(?<![\w$])([\w$]+)\s*\(/g)) {
    if (!names.has(call[1]!)) continue;
    let index = call.index - 1;
    while (index >= 0 && /\s/.test(text[index]!)) index--;
    if (text[index] !== '.') counts.assertions++;
  }
  return counts;
}

function inventory(text: string) {
  return {
    tests: text.match(/\b(?:test|it)\s*\(/g)?.length ?? 0,
    assertions: text.match(/\bassert\s*\.\s*\w+\s*\(/g)?.length ?? 0,
  };
}

function scripts(text: string | undefined) {
  if (text === undefined) return undefined;
  const pkg = JSON.parse(text);
  if (!pkg || typeof pkg !== 'object' || Array.isArray(pkg)) throw new Error('Invalid package');
  return pkg.scripts;
}

function timeouts(text: string) {
  const constants = new Map<string, number>();
  // Do not treat a line break before an operator as the end of a numeric initializer.
  const declarations = /\bconst\s+([\w$]+)\s*(?::\s*number\s*)?=\s*(?=\S)([^;\n]+)/g;
  for (const match of text.matchAll(declarations)) {
    const [, name, value] = match;
    const end = match.index + match[0].length;
    const continued = text[end] === '\n' && /^\s*[+*/%.?&|^<>=-]/.test(text.slice(end));
    constants.set(name!, continued || constants.has(name!) ? Number.NaN : numericLiteral(value!.trim()));
  }
  const options = text.matchAll(/[{,]\s*(timeout(?:Ms)?)\s*(?::([^,}]+)|(?=[,}]))/g);
  return Array.from(options, match => {
    const value = (match[2] ?? match[1]!).trim();
    return constants.get(value) ?? numericLiteral(value);
  });
}

function numericLiteral(value: string) {
  if (!/^\d[\d_]*(?:\.\d[\d_]*)?(?:e[+-]?\d+)?$/i.test(value) || /_(?!\d)/.test(value)) return Number.NaN;
  return Number(value.replaceAll('_', ''));
}

function checkTimeouts(file: string, before: string, after: string, limit: number | undefined, reject: Reject) {
  const previous = timeouts(before);
  for (const [index, value] of timeouts(after).entries()) {
    const old = previous[index];
    if (!Number.isFinite(value) || (old !== undefined && !Number.isFinite(old))) {
      reject('timeout-unresolved', file, 'Cannot resolve timeout to a numeric literal or same-file constant');
      continue;
    }
    if (old === value) continue;
    const ceiling = limit ?? old ?? -1;
    if (!Number.isFinite(ceiling) || value > ceiling) {
      reject('timeout', file, 'Timeout added or increased beyond policy');
    }
  }
}

// Inspect the whole body, including assertions left unchanged inside a new wrapper.
function retryWrappers(text: string) {
  let count = 0;
  const wrappers = /\btry\s*\{|\.\s*(?:forEach|map|some|every|reduce)\s*\(|\b(?:for(?:\s+await)?|while)\s*\(|\bdo\s*\{|\bfunction\s+(\w+)\s*\(|\b(?:const|let|var)\s+(\w+)\s*=\s*(?:async\s*)?\([^)]*\)\s*=>/g;
  for (const match of text.matchAll(wrappers)) {
    const name = match[1] ?? match[2];
    const callback = match[0].startsWith('.');
    const opening = match.index + match[0].length;
    let start = opening;
    if (match[0].endsWith('(')) {
      let depth = 1;
      while (depth && start < text.length) {
        const char = text[start++];
        if (char === '(') depth++;
        if (char === ')') depth--;
      }
    }
    if (callback) {
      count += assertionCount(text.slice(opening, start));
      continue;
    }
    if (match[0].endsWith('{')) start--;
    while (/\s/.test(text[start] ?? '')) start++;
    let end = start;
    if (text[start] === '{') {
      let depth = 1;
      while (depth && ++end < text.length) {
        if (text[end] === '{') depth++;
        if (text[end] === '}') depth--;
      }
    } else {
      end = text.indexOf(';', start);
      if (end < 0) end = text.length;
    }
    const body = text.slice(start, end);
    if (match[0].startsWith('try')) {
      if (/^\s*catch\b/.test(text.slice(end + 1))) count += assertionCount(body);
    } else if (!name || new RegExp(`\\b${name}\\s*\\(`).test(body)) {
      count += assertionCount(body) + inventory(body).tests;
    }
  }
  return count;
}

function assertionCount(body: string) {
  return body.match(/\bassert\s*[.(]/g)?.length ?? 0;
}

const forbidden: [string, RegExp, string][] = [
  ['skip', /\.\s*(?:skip|todo)\b|\b(?:test|it|describe)\s*(?:\.\s*only\b|\[\s*['"`](?:skip|todo|only)['"`]\s*\])/i, 'Disabled or exclusive test'],
  ['commented-test', /^\/[/*][^\n]*\b(?:test|it)\s*\(/m, 'Commented test'],
  ['retry', /\bretr(?:y|ies)["']?\s*[:=(]|--(?:test-)?retr(?:y|ies)\b|\b(?:rerun\w*|runTests?)\s*\(|\b(?:npm test|node --test)\b/i, 'Retry or test rerun'],
  ['suppression', /NOSONAR|eslint-disable|@ts-(?:ignore|expect-error)/, 'Analysis suppression'],
  ['preload', /--(?:require|import)\b|\bNODE_OPTIONS\b/, 'Node preload hook'],
];

function comments(text: string) {
  return text.split('\n').map(line => {
    const start = line.search(/\/[/*]/);
    return start < 0 ? line : line.slice(start);
  }).join('\n');
}

// A changed line may still contain an unchanged command or option.
function newTokenLine(pattern: RegExp, before: string, after: string) {
  if (!pattern.test(after)) return;
  const matches = new RegExp(pattern.source, pattern.flags + 'g');
  const existing = new Map<string, number>();
  for (const token of before.match(matches) ?? []) existing.set(token, (existing.get(token) ?? 0) + 1);
  for (const match of after.matchAll(matches)) {
    const remaining = existing.get(match[0]) ?? 0;
    if (!remaining) return after.slice(0, match.index).split('\n').length;
    existing.set(match[0], remaining - 1);
  }
}

export function checkPatch({ diff, baseFiles, candidateFiles, policy = {} }: Patch) {
  const violations: Violation[] = [];
  const reject: Reject = (rule, file, detail, line) => {
    violations.push(line === undefined ? { rule, file, detail } : { rule, file, line, detail });
  };
  const { files, changed } = parseDiff(diff, reject);
  const max = policy.maxChangedLines ?? 80;
  if (changed > max) reject('diff-size', '<diff>', `${changed} changed lines exceeds ${max}`);
  for (const [file, edit] of files) {
    const base = Object.hasOwn(baseFiles, file) ? baseFiles[file] : undefined;
    const candidate = Object.hasOwn(candidateFiles, file) ? candidateFiles[file] : undefined;
    if (/(?:^|\/)package\.json$/i.test(file)) {
      try {
        if (base === undefined && candidate === undefined || !isDeepStrictEqual(scripts(base), scripts(candidate))) {
          reject('package-scripts', file, 'Package scripts changed or missing snapshots');
        }
      } catch {
        reject('package-scripts', file, 'Cannot verify package scripts');
      }
    }
    const removed = edit.removed.join('\n');
    const added = edit.added.join('\n');
    for (const [rule, pattern, detail] of forbidden) {
      const scan = rule === 'commented-test' ? comments : (text: string) => text;
      const line = newTokenLine(pattern, scan(removed), scan(added));
      if (line !== undefined) reject(rule, file, detail, edit.lines[line - 1]);
      else if (candidate !== undefined) {
        // A new option can span both changed and unchanged lines.
        const fullLine = newTokenLine(pattern, scan(base ?? ''), scan(candidate));
        if (fullLine !== undefined) reject(rule, file, detail, fullLine);
      }
    }
    const before = code(base ?? removed);
    const after = code(candidate ?? added);
    const disabled = /[{,]\s*(?:skip|todo)\s*(?::(?!\s*false\s*[,}])[^,}]+|(?=[,}]))/;
    const disabledLine = newTokenLine(disabled, before, after);
    if (disabledLine !== undefined) reject('skip', file, 'Skip or todo option is not literal false', disabledLine);
    if (/(?:\.(?:test|spec)|(?:^|\/)(?:tests?|__tests__)\/.*)\.[cm]?[jt]sx?$/i.test(file)) {
      if ((!edit.created && base === undefined) || (edit.added.length && candidate === undefined)) {
        reject('inventory', file, 'Missing test snapshots');
      }
      checkTimeouts(file, before, after, policy.maxTimeoutMs, reject);
      const prev = testInventory(base ?? removed);
      const next = testInventory(candidate ?? added);
      for (const key of ['tests', 'assertions'] as const) {
        if (prev[key] > next[key]) reject('inventory', file, `${key} dropped from ${prev[key]} to ${next[key]}`);
      }
    }
    if (retryWrappers(after) > retryWrappers(before)) reject('retry', file, 'Retry or caught assertion');
  }
  return { ok: violations.length === 0, violations };
}

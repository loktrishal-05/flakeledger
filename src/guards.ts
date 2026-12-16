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

function protectedPath(file: string) {
  return /(?:^|\/)(?:\.github|node_modules|runs|ledger)(?:\/|$)/i.test(file)
    || /(?:^|\/)(?:src\/guards\.ts|fixture\/manifest\.json|sonar-project\.properties|\.sonarcloud\.properties|\.npmrc|npm-shrinkwrap\.json|[^/]*\.lockb?|[^/]*-lock\.(?:json|yaml|yml))$/i.test(file)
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
  return text.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\/|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`/g, ' ');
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
  const values = text.matchAll(/(?:\btimeout(?:Ms)?["']?\s*[:=(]|\.setTimeout\s*\()\s*([^,})\n]+)/gi);
  return Array.from(values, match => match[1]!.trim());
}

function checkTimeouts(file: string, before: string, after: string, limit: number | undefined, reject: Reject) {
  const previous = timeouts(before);
  for (const [index, value] of timeouts(after).entries()) {
    const old = previous[index];
    if (old === value) continue;
    const ms = Number(value.replaceAll('_', ''));
    const ceiling = limit ?? (old === undefined ? -1 : Number(old.replaceAll('_', '')));
    if (!Number.isFinite(ms) || !Number.isFinite(ceiling) || ms > ceiling) {
      reject('timeout', file, 'Timeout added, increased beyond policy or not statically measurable');
    }
  }
}

// Inspect the whole body, including assertions left unchanged inside a new wrapper.
function retryWrappers(text: string) {
  let count = 0;
  const wrappers = /\b(?:for(?:\s+await)?|while)\s*\(|\bdo\s*\{|\bfunction\s+(\w+)\s*\(|\b(?:const|let|var)\s+(\w+)\s*=\s*(?:async\s*)?\([^)]*\)\s*=>/g;
  for (const match of text.matchAll(wrappers)) {
    const name = match[1] ?? match[2];
    let start = match.index + match[0].length;
    if (match[0].endsWith('(')) {
      let depth = 1;
      while (depth && start < text.length) {
        const char = text[start++];
        if (char === '(') depth++;
        if (char === ')') depth--;
      }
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
    if (/\b(?:assert\s*\.|(?:test|it)\s*\()/.test(body)
        && (!name || new RegExp(`\\b${name}\\s*\\(`).test(body))) count++;
  }
  return count;
}

const forbidden: [string, RegExp, string][] = [
  ['skip', /\.\s*(?:skip|todo)\b|\b(?:skip|todo)["']?\s*:\s*true\b|\b(?:test|it|describe)\s*\.\s*only\b/i, 'Disabled or exclusive test'],
  ['commented-test', /(?:\/\/|\/\*)[^\n]*\b(?:test|it)\s*\(/, 'Commented test'],
  ['retry', /\bretr(?:y|ies)["']?\s*[:=(]|--(?:test-)?retr(?:y|ies)\b|\b(?:rerun\w*|runTests?)\s*\(|\b(?:npm test|node --test)\b/i, 'Retry or test rerun'],
  ['suppression', /NOSONAR|eslint-disable|@ts-(?:ignore|expect-error)/, 'Analysis suppression'],
  ['preload', /--(?:require|import)\b|\bNODE_OPTIONS\b/, 'Node preload hook'],
];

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
      const line = newTokenLine(pattern, removed, added);
      if (line !== undefined) reject(rule, file, detail, edit.lines[line - 1]);
      else if (candidate !== undefined) {
        // A new option can span both changed and unchanged lines.
        const fullLine = newTokenLine(pattern, base ?? '', candidate);
        if (fullLine !== undefined) reject(rule, file, detail, fullLine);
      }
    }
    const before = code(base ?? removed);
    const after = code(candidate ?? added);
    if (/(?:\.(?:test|spec)|(?:^|\/)(?:tests?|__tests__)\/.*)\.[cm]?[jt]sx?$/i.test(file)) {
      if ((!edit.created && base === undefined) || (edit.added.length && candidate === undefined)) {
        reject('inventory', file, 'Missing test snapshots');
      }
      const prev = inventory(before);
      const next = inventory(after);
      for (const key of ['tests', 'assertions'] as const) {
        if (prev[key] > next[key]) reject('inventory', file, `${key} dropped from ${prev[key]} to ${next[key]}`);
      }
    }
    if (retryWrappers(after) > retryWrappers(before)) reject('retry', file, 'Loop or recursion around test or assertion');
    checkTimeouts(file, base ?? removed, candidate ?? added, policy.maxTimeoutMs, reject);
  }
  return { ok: violations.length === 0, violations };
}

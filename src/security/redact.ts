import { entropy } from './entropy.ts';
import { homedir } from 'node:os';

interface Options {
  env?: NodeJS.ProcessEnv;
  secrets?: string[];
  providersOnly?: boolean;
  legacy?: boolean;
}

const sensitive = /(?:^|[_-])(?:password|passwd|secret|api[_-]?key|token|authorization|auth|credentials?|cookie|(?:database|mongodb|redis|postgres|mysql)_(?:url|uri)|aws_secret_access_key)$/i;
const provider = /(?:gh[pousr]_|github_pat_|glpat-|hf_(?=[\w-]{16})|AKIA|ASIA(?=[a-zA-Z0-9]{12})|squ_|sqp_|AIza|xox[a-z]-|[sr]k_live_|gsk_|npm_)[\w-]+|\bsk-[\w-]{16,}|\beyJ[\w-]+\.[\w-]+\.[\w-]+/g;
const marker = /^\[REDACTED(?::[\w-]+)?\]$/;
const home = homedir().split(/[\\/]/).map(part => part.replace(/[.*+?^{}()|[\]\\$]/g, '\\$&')).join('[/\\\\]+');

export function environmentSecrets(env = process.env) {
  return Object.entries(env).flatMap(([key, value]) => value && (sensitive.test(key)
    || /(?:^|_)(?:pass|key)$/i.test(key) || (/_url$/i.test(key) && value.includes('@'))) ? [value] : []);
}

function variants(value: string) {
  const bytes = Buffer.from(value);
  return [value, encodeURIComponent(value), bytes.toString('base64'), bytes.toString('base64url'),
    JSON.stringify(value).slice(1, -1)];
}

function context(key: string, value: string) {
  if (!value || marker.test(value)) return;
  if (/^authorization$/i.test(key) && /^Bearer \$\{[A-Za-z_]\w*\}$/.test(value)) return;
  if (sensitive.test(key)) return 'credential';
  if (key && value.length >= 24 && !/^branch$|^(?:runtimerun|runtimetrace|checkpoint|subagentsession|session|trace|span|run|step|message|task|call|effect|receipt)?id$|sha|commit|integrity|hash|digest|checksum/i.test(key)
      && /^[\w+/=-]+$/.test(value) && entropy(value) >= 4.2) return 'entropy';
}

// Distinguish source declarations and type annotations from data assignments.
function sourceExpression(text: string, match: RegExpExecArray, value: string) {
  if (match[1] || match[0].includes('"')) return false;
  const before = text.slice(Math.max(0, match.index - 8), match.index);
  if (/\btype$/.test(before)) return true;
  if (/^(?:[=>]|\(\)|process\.env\.|undefined\))/.test(value)) return true;
  if (match[0].endsWith(': ') && /^(?:(?:string|Token|plain|omit)\b|`)/.test(value)) return true;
  return match[0].endsWith(' = ') && (/^(?:typeof|`|\/|[\w.]+\()/.test(value)
    || value.endsWith(';') || value.endsWith(')') || text.startsWith(' ?', match.index + match[0].length + value.length));
}

function assignments(text: string, mask: (kind: string) => string) {
  const prefix = /(?:^|[^\w.-])(?:--([\w-]{1,96})[ \t]+|["']?([\w-]{1,96})["']?[ \t]*[:=][ \t]*)/gm;
  const field = /"([^"\r\n]*)"|'([^'\r\n]*)'|([^\s"',{}]+)/y;
  const nested = /[\w-]{1,96}[:=](?=[^\s=])/y;
  const parts = [];
  let offset = 0;
  for (let match; (match = prefix.exec(text));) {
    const key = match[1] ?? match[2]!;
    nested.lastIndex = prefix.lastIndex;
    if (!sensitive.test(key) && nested.test(text)) {
      prefix.lastIndex--;
      continue;
    }
    field.lastIndex = prefix.lastIndex;
    const found = field.exec(text);
    if (!found) continue;
    const value = found[1] ?? found[2] ?? found[3]!;
    prefix.lastIndex = field.lastIndex;
    const start = field.lastIndex - found[0].length + Number(found[3] === undefined);
    if (sourceExpression(text, match, value)) continue;
    const kind = context(key, value);
    if (!kind) continue;
    parts.push(text.slice(offset, start), mask(kind));
    offset = start + value.length;
  }
  return parts.join('') + text.slice(offset);
}

export function redact<T>(value: T, options: Options = {}): T {
  const mask = (kind: string) => options.legacy ? '[REDACTED]' : '[REDACTED:' + kind + ']';
  const secrets = options.providersOnly ? [] : (options.secrets ?? environmentSecrets(options.env))
    .filter(Boolean).flatMap(variants).sort((a, b) => b.length - a.length);
  const localHome = new RegExp(home, 'gi');
  const path = options.legacy ? '~' : mask('home');
  function clean(input: string) {
    let text = input;
    for (const secret of secrets) {
      if (!text.includes(secret)) continue;
      text = text.split(/(\[REDACTED(?::[\w-]+)?\])/g)
        .map((chunk, index) => index % 2 ? chunk : chunk.replaceAll(secret, mask('env'))).join('');
    }
    text = text.replace(provider, () => mask('token'));
    if (options.providersOnly) return text;
    return assignments(text
      .replace(/^(?:set-cookie|cookie|authorization):[^\r\n]+/gim, line =>
        line.slice(0, line.indexOf(':') + 1) + ' ' + mask('credential'))
      .replace(/-----BEGIN [A-Z ]{0,32}PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]{0,32}PRIVATE KEY-----|$)/g, mask('pem'))
      .replace(/\b(Bearer|Basic)[ \t]+[\w.+/=-]+/gi, (all, scheme) => /^basic [a-zA-Z]+$/.test(all) ? all : scheme + ' ' + mask('auth'))
      .replace(/(:\/\/)[^/:\s@]+:[^/\s@]*@/g, '$1' + mask('url') + '@')
      .replace(localHome, path)
      .replace(/(?:[a-z]:[\\/]+users[\\/]+|(?<!\.)\/(?:home|Users)\/)[^\\/\r\n"']+/gi, path), mask);
  }
  function visit(item: unknown, key = ''): unknown {
    if (typeof item === 'string') {
      const kind = !options.providersOnly && context(key, item);
      return kind ? mask(kind) : clean(item);
    }
    if (!options.providersOnly && item !== null && sensitive.test(key)) return mask('credential');
    if (Array.isArray(item)) return item.map(entry => visit(entry));
    if (!item || typeof item !== 'object') return item;
    return Object.fromEntries(Object.entries(item).map(([name, entry]) => [clean(name), visit(entry, name)]));
  }
  return visit(value) as T;
}

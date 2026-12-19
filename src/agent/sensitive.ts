import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join, relative, resolve, posix, win32, isAbsolute } from 'node:path';
import { configDir } from '../config/paths.ts';
import { globToMatcher } from './tools/matcher.ts';

export const protectedMessage = 'Protected file. The user may grant exact path access in user config (sensitive.json).';
const privateDirs = new Set(['.git', '.ssh', '.aws', '.azure', '.gcloud', '.kube', '.terraform']);
const names = new Set(['.env', '.npmrc', '.pypirc', '.netrc', '_netrc', '.git-credentials', 'kubeconfig']);
const examples = new Set(['.env.example', '.env.sample', '.env.template']);

function protectedName(path: string) {
  const parts = path.split('/');
  const name = parts.at(-1)!;
  return parts.some(part => privateDirs.has(part)) || path.includes('/.config/gcloud/')
    || path.endsWith('/.config/gcloud') || path.endsWith('/.docker/config.json')
    || names.has(name) || (name.startsWith('.env.') && !examples.has(name))
    || name.startsWith('id_rsa') || name.startsWith('id_ed25519')
    || /\.(pem|key|p12|pfx|tfstate|tfvars)(?:\.|$)/.test(name);
}

function userPolicy(root: string) {
  const file = join(configDir(), 'sensitive.json');
  if (!existsSync(file)) return {};
  const local = relative(root, realpathSync(file));
  if (!isAbsolute(local) && local.split(/[\\/]/)[0] !== '..') return {};
  const policy = JSON.parse(readFileSync(file, 'utf8'));
  for (const list of [policy.extra, policy.allow]) {
    if (list !== undefined && (!Array.isArray(list) || list.some(item => typeof item !== 'string'))) {
      throw new Error('Invalid user sensitive.json');
    }
  }
  return policy as { extra?: string[]; allow?: string[] };
}

function canonical(file: string) {
  let ancestor = file;
  while (!existsSync(ancestor) && dirname(ancestor) !== ancestor) ancestor = dirname(ancestor);
  if (!existsSync(ancestor)) return file;
  return resolve(realpathSync(ancestor), relative(ancestor, file));
}

function windowsName(path: string) {
  return path.split('/').map(part => {
    let value = part.split(':')[0]!.trimEnd();
    while (value.endsWith('.')) value = value.slice(0, -1).trimEnd();
    return value;
  }).join('/');
}

export function isSensitivePath(path: string, root: string, allowExceptions = true): boolean {
  const windows = win32.isAbsolute(root) && !root.startsWith('/') || /^[a-z]:[\\/]/i.test(path)
    || (process.platform === 'win32' && !root.startsWith('/'));
  const api = windows ? win32 : posix;
  const normalize = (value: string) => (windows ? value.toLowerCase() : value).replaceAll('\\', '/');
  const absolute = api.resolve(root, path);
  const native = windows === (process.platform === 'win32');
  const base = native ? canonical(resolve(root)) : root;
  const actual = native ? canonical(absolute) : absolute;
  const local = normalize(api.relative(base, actual));
  const policy = userPolicy(base);
  if (allowExceptions && policy.allow?.some(item => normalize(item) === local)) return false;
  const requested = normalize(api.relative(root, absolute));
  return [absolute, actual].some(file => {
    const name = normalize(file);
    return protectedName(windows ? windowsName(name) : name);
  }) || !!policy.extra?.some(pattern => {
    const matcher = globToMatcher(normalize(pattern));
    return matcher.test(local) || matcher.test(requested);
  });
}

export function rememberSensitive(path: string, content: string, ctx: { cwd: string; sensitiveValues?: Set<string> }) {
  if (!ctx.sensitiveValues || !isSensitivePath(path, ctx.cwd, false)) return;
  function collect(value: unknown) {
    if (typeof value === 'string' && value) ctx.sensitiveValues!.add(value);
    else if (value && typeof value === 'object') Object.values(value).forEach(collect);
  }
  try { collect(JSON.parse(content)); } catch { /* Non-JSON credentials are handled line by line. */ }
  for (const line of content.split(/\r?\n/)) {
    if (line.trim()) ctx.sensitiveValues.add(line.trim());
    const value = line.slice(line.indexOf('=') + 1).trim().replace(/^["']|["']$/g, '');
    if (value) ctx.sensitiveValues.add(value);
  }
}

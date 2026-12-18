import { basename, relative } from 'node:path';
import type { ToolContext } from './tools/types.ts';

const known = /(?:sk-|gh[pousr]_|github_pat_|glpat-|xox[baprs]-|sk_live_|AIza|npm_|AKIA|ASIA|rk_live_|SG\.|hf_)[\w-]{16,}|-----BEGIN [A-Z ]{0,16}PRIVATE KEY-----/;
const exposed = /^(NEXT_PUBLIC_|VITE_|REACT_APP_|PUBLIC_|EXPO_PUBLIC_|GATSBY_|NUXT_PUBLIC_)/i;
const credential = /key|secret|token|password|passwd|credential/i;
const placeholder = /^(changeme|your[-_]key[-_]here|replace[-_]me|example|placeholder|null|undefined)$/i;

function randomLooking(value: string) {
  if (value.length < 16 || !/^[\w+./=-]+$/.test(value)) return false;
  const counts = new Map<string, number>();
  for (const char of value) counts.set(char, (counts.get(char) ?? 0) + 1);
  let entropy = 0;
  for (const count of counts.values()) {
    const p = count / value.length;
    entropy -= p * Math.log2(p);
  }
  return entropy >= 3.5;
}

function unsafeAssignment(line: string) {
  for (const match of line.matchAll(/\b(\w+)["']?\s*[:=]\s*/g)) {
    const name = match[1]!;
    if (!credential.test(name) && !exposed.test(name)) continue;
    const rest = line.slice(match.index + match[0].length);
    const quote = rest[0] ?? '';
    const quoted = ['"', "'", String.fromCharCode(96)].includes(quote);
    const value = quoted ? rest.slice(1).split(quote, 1)[0]! : rest.split(/[\s,;#}]/, 1)[0]!;
    if (!value || placeholder.test(value)) continue;
    const key = credential.test(name);
    if (exposed.test(name) && (key || randomLooking(value))) return true;
    if (name.endsWith('Env') && /^[A-Z_]+$/.test(value)) continue;
    if (key && randomLooking(value) && (quoted || !value.includes('.'))) return true;
  }
  return false;
}

export function secretFinding(path: string, source: string) {
  const lines = source.split(/\r?\n/);
  if (!known.test(source) && !lines.some((line, index) => {
    const next = lines[index + 1]?.trimStart();
    return unsafeAssignment(next && /^["']/.test(next) ? line + next : line);
  })) return;
  const client = /(?:(?:^|\/)(?:src|app|pages|public)\/|\.(?:html|jsx|tsx|vue|svelte)$)/i.test(path.replaceAll('\\', '/'));
  return (client ? 'Critical client-side credential risk.' : 'Potential credential exposure.')
    + ' Use a server-side environment variable or secret manager and keep .env ignored by git.';
}

function packageRisk(before: string, after: string) {
  try {
    const old = JSON.parse(before || '{}');
    const next = JSON.parse(after || '{}');
    for (const field of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies',
      'bundledDependencies', 'bundleDependencies', 'overrides', 'resolutions', 'publishConfig']) {
      if (JSON.stringify(old[field]) !== JSON.stringify(next[field])) return true;
    }
    return Object.keys(next.scripts ?? {}).some(key =>
      /^(pre|post)?(install|prepare|pack|publish|publishOnly)$/.test(key) && old.scripts?.[key] !== next.scripts[key]);
  } catch {
    return true;
  }
}

export function requiresReview(path: string, before: string, after: string) {
  const name = basename(path.replaceAll('\\', '/')).toLowerCase();
  if (name === 'package.json' && packageRisk(before, after)) return true;
  if ((name.startsWith('requirements') && name.endsWith('.txt')) || ['.npmrc', '.yarnrc', '.yarnrc.yml', 'pip.conf', 'pip.ini',
    'pyproject.toml', 'pipfile', 'cargo.toml', 'go.mod', 'gemfile', 'composer.json', 'pom.xml',
    'build.gradle', 'package-lock.json', 'pnpm-lock.yaml', 'yarn.lock'].includes(name)) return true;
  return after.split(/\r?\n/).some(line => /registry|index[-_]url/i.test(line) && /https?:\/\//i.test(line)
    && !before.includes(line));
}

export async function admit(ctx: ToolContext, abs: string, before = '', after = '') {
  const path = relative(ctx.cwd, abs);
  const finding = secretFinding(path, after);
  if (finding) throw new Error(finding);
  if (requiresReview(path, before, after) && !await ctx.review?.(path, after)) {
    throw new Error('Explicit approval required for dependency, registry or lifecycle changes.');
  }
}

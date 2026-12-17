import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, parse as parsePath, relative, resolve, sep } from 'node:path';
import { parseJsonc } from './jsonc.ts';
import { configDir } from './paths.ts';
import { isRecord, validateConfig, type ConfigError, type FlakeConfig } from './schema.ts';

const defaults: FlakeConfig = {
  mode: 'build', motion: 'auto', theme: 'night-shift', defaultAgent: 'build', compaction: { auto: true },
};
const options = ['model', 'theme', 'motion', 'mode', 'agent'] as const;
export type ConfigFlags = Partial<Record<typeof options[number], string>>;
type LoadOptions = {
  cwd?: string;
  homedir?: string;
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  flags?: ConfigFlags;
};

function projectFiles(cwd: string) {
  const files: string[] = [];
  for (let dir = cwd; ; dir = dirname(dir)) {
    files.push(join(dir, '.flakeledger', 'config.json'));
    if (existsSync(join(dir, '.git')) || dirname(dir) === dir) break;
  }
  return files.reverse();
}

function canonical(path: string) {
  try {
    return realpathSync.native(path);
  } catch {
    return resolve(path);
  }
}

function inside(base: string, file: string) {
  const path = relative(base, file);
  if (isAbsolute(path) || path === '..' || path.startsWith(`..${sep}`)) return undefined;
  return path.split(sep).join('/');
}

function display(file: string, cwd: string, home: string) {
  const path = canonical(file);
  const local = inside(cwd, path);
  if (local) return local;
  const personal = inside(home, path);
  if (personal) return `~/${personal}`;
  const parts = path.slice(parsePath(path).root.length).split(sep);
  return `…/${parts.slice(-2).join('/')}`;
}

function priorFields(old: unknown, value: Record<string, unknown>, path: string, prefix: string,
  sources: Map<string, string>) {
  if (!isRecord(old)) return {};
  if (prefix !== 'mcp.' || old.type === value.type) return old;
  // A transport switch keeps shared settings and drops transport-specific fields.
  const common = new Set(['enabled', 'timeoutMs']);
  for (const field of Object.keys(old)) {
    const child = `${path}.${field}`;
    const item = old[field];
    if (isRecord(item)) {
      for (const key of Object.keys(item)) sources.delete(`${child}.${key}`);
    } else if (!common.has(field)) sources.delete(child);
  }
  return Object.fromEntries(Object.entries(old).filter(([field]) => common.has(field)));
}

// Use own properties even for user-defined map entries named __proto__ or constructor.
function merge(base: Record<string, unknown>, layer: Record<string, unknown>, source: string,
  sources: Map<string, string>, prefix = ''): Record<string, unknown> {
  const result = { ...base };
  for (const [key, value] of Object.entries(layer)) {
    const path = prefix + key;
    const old = Object.hasOwn(base, key) ? base[key] : undefined;
    let next = value;
    if (isRecord(value)) {
      const prior = priorFields(old, value, path, prefix, sources);
      next = merge(prior, value, source, sources, `${path}.`);
    } else {
      if ((path === 'permissions' || path === 'instructions') && Array.isArray(old)) next = old.concat(value);
      sources.set(path, source);
    }
    Object.defineProperty(result, key, { value: next, enumerable: true, writable: true, configurable: true });
  }
  return result;
}

export function loadConfig({ cwd = process.cwd(), env = process.env, flags = {},
  homedir: home = homedir(), platform = process.platform }: LoadOptions = {}) {
  cwd = canonical(cwd);
  const realHome = canonical(home);
  const sources = new Map<string, string>();
  const files: string[] = [];
  const errors: ConfigError[] = [];
  let config: FlakeConfig = {};

  function apply(value: unknown, source: string) {
    const checked = validateConfig(value, source);
    if (checked.errors.length) errors.push(...checked.errors);
    else config = merge(config, checked.config, source, sources);
  }

  function parse(text: string, source: string) {
    try {
      apply(parseJsonc(text, source), source);
    } catch (error) {
      errors.push({ path: '$', message: error instanceof SyntaxError ? error.message : `${source}: invalid config` });
    }
  }

  function read(file: string, kind: string) {
    const name = display(file, cwd, realHome);
    const source = `${kind}:${name}`;
    try {
      const text = readFileSync(file, 'utf8');
      files.push(name);
      parse(text, source);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        errors.push({ path: '$', message: `${source}: cannot read config` });
      }
    }
  }

  apply(defaults, 'default');
  read(resolve(cwd, configDir(env, platform, home), 'config.json'), 'global');
  for (const file of projectFiles(cwd)) read(file, 'project');
  const inline = env.FLAKELEDGER_CONFIG_CONTENT;
  if (inline !== undefined) parse(inline, 'env:FLAKELEDGER_CONFIG_CONTENT');
  for (const key of options) {
    if (key === 'agent') continue;
    const variable = `FLAKELEDGER_${key.toUpperCase()}`;
    if (env[variable] !== undefined) apply({ [key]: env[variable] }, `env:${variable}`);
  }
  for (const key of options) {
    if (flags[key] !== undefined) apply({ [key === 'agent' ? 'defaultAgent' : key]: flags[key] }, `flag:--${key}`);
  }
  return { config, sources, errors, files };
}

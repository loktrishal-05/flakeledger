import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, parse as parsePath, relative, resolve, sep } from 'node:path';
import { parseJsonc } from './jsonc.ts';
import { restrictMode } from '../agent/permissions.ts';
import { PRESETS } from '../agent/providers/presets.ts';
import { isTrusted, trustPath, workspaceIdentity } from './trust.ts';
import { configDir } from './paths.ts';
import { isRecord, validateConfig, type ConfigError, type FlakeConfig } from './schema.ts';

const defaults: FlakeConfig = {
  mode: 'build', motion: 'auto', theme: 'night-shift', defaultAgent: 'build', review: { enabled: false }, compaction: { auto: true },
  learning: { enabled: true },
};
const options = ['model', 'theme', 'motion', 'mode', 'agent'] as const;
export type ConfigFlags = Partial<Record<typeof options[number], string>>;
type LoadOptions = {
  cwd?: string;
  homedir?: string;
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  flags?: ConfigFlags;
  trustProject?: boolean;
  approvedDigest?: string;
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
  homedir: home = homedir(), platform = process.platform, trustProject = false, approvedDigest }: LoadOptions = {}) {
  cwd = canonical(cwd);
  const realHome = canonical(home);
  const sources = new Map<string, string>();
  const files: string[] = [];
  const errors: ConfigError[] = [];
  let config: FlakeConfig = {};
  const identity = workspaceIdentity(cwd);
  let trusted = false;
  try {
    trusted = isTrusted(identity, trustPath(identity, env, platform, home));
  } catch { /* Invalid or inaccessible storage cannot establish trust. */ }
  trusted ||= trustProject || env.FLAKELEDGER_TRUST_PROJECT === '1' || approvedDigest === identity.digest;
  const projects: { config: FlakeConfig; source: string }[] = [];

  // An untrusted project layer is ignored, so its mistakes must not block inspection.
  function fail(source: string, ...found: ConfigError[]) {
    if (trusted || !source.startsWith('project:')) errors.push(...found);
  }

  function apply(value: unknown, source: string) {
    const checked = validateConfig(value, source);
    if (source.startsWith('env:')) delete checked.config.learning;
    if (checked.errors.length) fail(source, ...checked.errors);
    else if (source.startsWith('project:')) projects.push({ config: checked.config, source });
    else config = merge(config, checked.config, source, sources);
  }

  function parse(text: string, source: string) {
    try {
      apply(parseJsonc(text, source), source);
    } catch (error) {
      fail(source, { path: '$', message: error instanceof SyntaxError ? error.message : `${source}: invalid config` });
    }
  }

  function read(file: string, kind: string) {
    const name = display(file, cwd, realHome);
    const source = `${kind}:${name}`;
    try {
      const text = kind === 'project' ? identity.files.get(file) : readFileSync(file, 'utf8');
      if (text === undefined) {
        if (existsSync(file)) fail(source, { path: '$', message: `${source}: cannot read config` });
        return;
      }
      files.push(name);
      parse(text, source);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        fail(source, { path: '$', message: `${source}: cannot read config` });
      }
    }
  }

  apply(defaults, 'default');
  read(resolve(cwd, configDir(env, platform, home), 'config.json'), 'global');
  for (const file of projectFiles(cwd)) read(file, 'project');
  for (const [file, content] of identity.files) {
    if (!file.endsWith('flakeledger.json')) continue;
    try {
      const value = parseJsonc(content, 'flakeledger.json');
      if (isRecord(value)) {
        const keys = ['model', 'smallModel', 'defaultAgent', 'providers', 'permissions', 'mode', 'agent', 'mcp', 'command', 'instructions', 'webfetch', 'review'];
        apply(Object.fromEntries(Object.entries(value).filter(([key]) => keys.includes(key))), 'project:flakeledger.json');
      }
    } catch { errors.push({ path: '$', message: 'Invalid flakeledger.json' }); }
  }
  const global = config;
  const globalMode = sources.get('mode')?.startsWith('global:') ? global.mode : undefined;
  let inlineMode: FlakeConfig['mode'];
  let inlineMcp: FlakeConfig['mcp'];
  const inline = env.FLAKELEDGER_CONFIG_CONTENT;
  if (trusted) {
    for (const project of projects) {
      const layer = structuredClone(project.config);
      delete layer.lean;
      // Only user configuration may enable or disable learning.
      delete layer.learning;
      if (layer.permissions) layer.permissions = layer.permissions.filter(rule => rule.action !== 'allow');
      if (layer.webfetch) delete layer.webfetch.allowPrivate;
      // Project MCP definitions cannot inherit user credentials.
      if (layer.mcp) for (const [name, server] of Object.entries(layer.mcp)) {
        server.envAllow = [];
        if (global.mcp && Object.hasOwn(global.mcp, name)) {
          config = { ...config, mcp: Object.fromEntries(Object.entries(config.mcp ?? {}).filter(([key]) => key !== name)) };
        }
      }
      config = merge(config, layer, project.source, sources);
    }
  }
  const projectConfig = config;
  config = global;
  if (inline !== undefined) {
    try {
      const checked = validateConfig(parseJsonc(inline, 'env'), 'env');
      if (!checked.errors.length) {
        inlineMode = checked.config.mode;
        inlineMcp = checked.config.mcp;
        config = merge(config, checked.config, 'env', new Map());
      }
    } catch { /* The effective layer reports errors below. */ }
  }
  const user = config;
  config = projectConfig;
  if (inline !== undefined) {
    // The user layer must never inherit project MCP fields.
    if (inlineMcp) config = { ...config, mcp: { ...config.mcp, ...inlineMcp } };
    parse(inline, 'env:FLAKELEDGER_CONFIG_CONTENT');
  }
  for (const key of options) {
    if (key === 'agent') continue;
    const variable = `FLAKELEDGER_${key.toUpperCase()}`;
    if (env[variable] !== undefined) apply({ [key]: env[variable] }, `env:${variable}`);
  }
  for (const key of options) {
    if (flags[key] !== undefined) apply({ [key === 'agent' ? 'defaultAgent' : key]: flags[key] }, `flag:--${key}`);
  }
  // Only the user or a preset supplies credential bindings. A project endpoint
  // must match a user-approved HTTPS origin before inheriting any credentials.
  for (const [id, provider] of Object.entries(config.providers ?? {})) {
    const preset = Object.hasOwn(PRESETS, id) ? PRESETS[id] : undefined;
    const personal = user.providers && Object.hasOwn(user.providers, id) ? user.providers[id] : undefined;
    const projectProvider = projects.some(layer => layer.config.providers && Object.hasOwn(layer.config.providers, id));
    if (!trusted || !projectProvider) continue;
    const allowed = personal?.baseUrl ?? preset?.baseUrl;
    const endpoint = provider.baseUrl ?? allowed;
    const origin = endpoint && URL.parse(endpoint);
    const approved = allowed && URL.parse(allowed);
    const projectEndpoint = projects.some(layer => layer.config.providers?.[id]?.baseUrl !== undefined);
    const same = (!projectEndpoint && endpoint === allowed) || (!!personal?.baseUrl && origin && approved &&
      origin.protocol === 'https:' && origin.origin === approved.origin);
    const updated = { ...provider };
    if (same) {
      if (personal?.apiKeyEnv !== undefined) updated.apiKeyEnv = personal.apiKeyEnv;
      else if (preset?.apiKeyEnv) updated.apiKeyEnv = preset.apiKeyEnv;
      else if (updated.type === 'anthropic') updated.apiKeyEnv = '';
      else delete updated.apiKeyEnv;
      if (personal?.headers) updated.headers = personal.headers;
      else if (personal?.headers === undefined && !projects.some(layer => layer.config.providers?.[id]?.headers)) delete updated.headers;
    } else {
      if (updated.type === 'anthropic' || preset?.apiKeyEnv || personal?.apiKeyEnv || updated.apiKeyEnv) updated.apiKeyEnv = '';
      if (personal?.headers || updated.headers) updated.headers = Object.assign({}, ...projects.map(layer => layer.config.providers?.[id]?.headers));
    }
    config.providers = { ...config.providers, [id]: updated };
  }
  if (config.mode && sources.get('mode')?.startsWith('project:')) {
    config.mode = restrictMode(config.mode, user.mode ?? 'build');
  }
  const ceiling = trusted ? inlineMode ?? globalMode : 'plan';
  return { config, sources, errors, files, trusted, identity, projects, ceiling };

}

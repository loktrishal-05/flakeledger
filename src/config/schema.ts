import { PRESETS } from '../agent/providers/presets.ts';
import type { Mode } from '../agent/permissions.ts';

export type AgentEntry = {
  description?: string; mode?: 'primary' | 'subagent' | 'all'; model?: string;
  tools?: string[]; permission?: Mode; prompt?: string;
};

type Strings = Record<string, string>;
type Model = {
  name?: string;
  contextWindow?: number;
  maxOutput?: number;
  inputCostPerMTok?: number;
  outputCostPerMTok?: number;
  reasoning?: boolean;
};
type Provider = {
  type?: 'openai-compatible' | 'anthropic' | 'tirion' | 'scripted';
  baseUrl?: string;
  apiKeyEnv?: string;
  script?: string;
  headers?: Strings;
  models?: Record<string, Model>;
};
export type McpServer = { enabled?: boolean; timeoutMs?: number; envAllow?: string[] } & (
  | { type: 'local'; command: string[]; env?: Strings; cwd?: string }
  | { type: 'remote'; url: string; headers?: Strings }
);

export type FlakeConfig = {
  $schema?: string;
  model?: string;
  smallModel?: string;
  defaultAgent?: string;
  providers?: Record<string, Provider>;
  webfetch?: { allowPrivate?: boolean };
  permissions?: { tool: string; pattern?: string; action: 'allow' | 'ask' | 'deny' }[];
  mode?: 'plan' | 'build' | 'auto';
  theme?: string;
  motion?: 'auto' | 'full' | 'reduced' | 'off';
  keybinds?: Strings;
  command?: Record<string, { template: string; description?: string; agent?: string; model?: string }>;
  agent?: Record<string, AgentEntry>;
  instructions?: string[];
  mcp?: Record<string, McpServer>;
  tui?: { sidebar?: 'auto' | 'show' | 'hide'; scrollSpeed?: number; plain?: boolean };
  review?: { enabled?: boolean };
  lean?: { maxNewDependencies?: number; maxNewFiles?: number; maxAdditions?: number; maxAdditionRatio?: number; maxOutsideFiles?: number };
  compaction?: { auto?: boolean; threshold?: number; reserveTokens?: number };
  learning?: { enabled?: boolean };
};

export type ConfigError = { path: string; message: string };
type Report = (path: string, message: string) => void;
type Check = (value: unknown, path: string, report: Report) => void;

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function scalar(expected: string, valid: (v: unknown) => boolean): Check {
  return (value, path, report) => {
    if (!valid(value)) report(path, `expected ${expected}`);
  };
}

const text = scalar('string', v => typeof v === 'string');
const bool = scalar('boolean', v => typeof v === 'boolean');
const nonnegative = scalar('nonnegative integer', v => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0);
const numeric = scalar('number', Number.isFinite);
const choice = (...options: string[]) => scalar(options.join(' | '), v => typeof v === 'string' && options.includes(v));

function list(check: Check): Check {
  return (value, path, report) => {
    if (!Array.isArray(value)) return report(path, 'expected array');
    value.forEach((item, i) => check(item, `${path}.${i}`, report));
  };
}

function dictionary(check: Check, validKey?: (key: string) => boolean): Check {
  return (value, path, report) => {
    if (!isRecord(value)) return report(path, 'expected object');
    for (const [key, item] of Object.entries(value)) {
      if (validKey && !validKey(key)) report(path, 'invalid MCP server name');
      else check(item, `${path}.${key}`, report);
    }
  };
}

function shape(fields: Record<string, Check>, ...required: string[]): Check {
  return (value, path, report) => {
    if (!isRecord(value)) return report(path, 'expected object');
    const prefix = path ? `${path}.` : '';
    for (const key of required) {
      if (!Object.hasOwn(value, key)) report(prefix + key, 'required');
    }
    for (const [key, item] of Object.entries(value)) {
      if (Object.hasOwn(fields, key)) fields[key]!(item, prefix + key, report);
      else report(prefix + key, 'unknown key');
    }
  };
}

const strings = dictionary(text);
const provider = shape({
  type: choice('openai-compatible', 'anthropic', 'tirion', 'scripted'),
  baseUrl: text, apiKeyEnv: text, headers: strings, script: text,
  models: dictionary(shape({
    name: text, contextWindow: numeric, maxOutput: numeric, reasoning: bool,
    inputCostPerMTok: numeric, outputCostPerMTok: numeric,
  })),
});
const providers = dictionary((value, path, report) => {
  provider(value, path, report);
  if (isRecord(value) && !Object.hasOwn(value, 'type') && !Object.hasOwn(PRESETS, path.slice('providers.'.length))) {
    report(`${path}.type`, 'required');
  }
});
const serverOptions = {
  type: text, enabled: bool, envAllow: list(text),
  timeoutMs: scalar('integer from 1 to 300000', v => typeof v === 'number' && Number.isInteger(v) && v > 0 && v <= 300_000),
};
const command: Check = (value, path, report) => {
  if (!Array.isArray(value) || typeof value[0] !== 'string' || !value[0].trim()) {
    return report(path, 'expected non-empty command array');
  }
  list(scalar('string without NUL', v => typeof v === 'string' && !v.includes('\0')))(value, path, report);
};
const url = scalar('HTTPS URL or localhost HTTP URL', value => {
  const parsed = typeof value === 'string' ? URL.parse(value) : null;
  return !!parsed && !parsed.username && !parsed.password && !parsed.hash &&
    (parsed.protocol === 'https:' ||
      (parsed.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname)));
});
const local = shape({ ...serverOptions, command, cwd: text, env: strings }, 'command');
const remote = shape({ ...serverOptions, url, headers: strings }, 'url');
const server: Check = (value, path, report) => {
  if (!isRecord(value)) return report(path, 'expected object');
  if (value.type === 'local') local(value, path, report);
  else if (value.type === 'remote') remote(value, path, report);
  else report(`${path}.type`, 'expected local | remote');
};

const root = shape({
  $schema: text, smallModel: text, defaultAgent: text, theme: text,
  model: scalar('provider/model', v => typeof v === 'string' && v.includes('/') &&
    v.split('/').every(part => part.trim().length > 0)),
  providers,
  webfetch: shape({ allowPrivate: bool }),
  permissions: list(shape({ tool: text, pattern: text, action: choice('allow', 'ask', 'deny') }, 'tool', 'action')),
  mode: choice('plan', 'build', 'auto'), motion: choice('auto', 'full', 'reduced', 'off'),
  command: dictionary(shape({ template: text, description: text, agent: text, model: text }, 'template')),
  agent: dictionary(shape({
    description: text, mode: choice('primary', 'subagent', 'all'), model: text, tools: list(text),
    permission: choice('plan', 'build', 'auto'), prompt: text,
  })),
  keybinds: strings, instructions: list(text), mcp: dictionary(server, key => /^[a-z0-9_-]{1,32}$/.test(key)),
  tui: shape({ sidebar: choice('auto', 'show', 'hide'), scrollSpeed: numeric, plain: bool }),
  review: shape({ enabled: bool }),
  lean: shape({ maxNewDependencies: nonnegative, maxNewFiles: nonnegative, maxAdditions: nonnegative, maxOutsideFiles: nonnegative,
    maxAdditionRatio: scalar('positive finite number', v => typeof v === 'number' && Number.isFinite(v) && v > 0) }),
  compaction: shape({ auto: bool, threshold: scalar('number in (0, 1]', v => typeof v === 'number' && v > 0 && v <= 1), reserveTokens: numeric }),
  learning: shape({ enabled: bool }),
} satisfies Record<keyof FlakeConfig, Check>);

export function validateConfig(value: unknown, source: string) {
  const errors: ConfigError[] = [];
  root(value, '', (path, message) => errors.push({ path: path || '$', message: `${source}: ${message}` }));
  const config: FlakeConfig = errors.length ? {} : value as FlakeConfig;
  return { config, errors };
}

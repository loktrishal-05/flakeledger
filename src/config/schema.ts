import { PRESETS } from '../agent/providers/presets.ts';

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
type Server =
  | { type: 'stdio'; command: string; args?: string[]; env?: Strings; enabled?: boolean }
  | { type: 'http'; url: string; headers?: Strings; enabled?: boolean };

export type FlakeConfig = {
  $schema?: string;
  model?: string;
  smallModel?: string;
  defaultAgent?: string;
  providers?: Record<string, Provider>;
  permissions?: { tool: string; pattern?: string; action: 'allow' | 'ask' | 'deny' }[];
  mode?: 'plan' | 'build' | 'auto';
  theme?: string;
  motion?: 'auto' | 'full' | 'reduced' | 'off';
  keybinds?: Strings;
  command?: Record<string, { template: string; description?: string; agent?: string; model?: string }>;
  instructions?: string[];
  mcp?: Record<string, Server>;
  tui?: { sidebar?: 'auto' | 'show' | 'hide'; scrollSpeed?: number; plain?: boolean };
  compaction?: { auto?: boolean; threshold?: number; reserveTokens?: number };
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
const numeric = scalar('number', Number.isFinite);
const choice = (...options: string[]) => scalar(options.join(' | '), v => typeof v === 'string' && options.includes(v));

function list(check: Check): Check {
  return (value, path, report) => {
    if (!Array.isArray(value)) return report(path, 'expected array');
    value.forEach((item, i) => check(item, `${path}.${i}`, report));
  };
}

function dictionary(check: Check): Check {
  return (value, path, report) => {
    if (!isRecord(value)) return report(path, 'expected object');
    for (const [key, item] of Object.entries(value)) check(item, `${path}.${key}`, report);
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
const stdio = shape({ type: text, command: text, args: list(text), env: strings, enabled: bool }, 'command');
const http = shape({ type: text, url: text, headers: strings, enabled: bool }, 'url');
const server: Check = (value, path, report) => {
  if (!isRecord(value)) return report(path, 'expected object');
  if (value.type === 'stdio') stdio(value, path, report);
  else if (value.type === 'http') http(value, path, report);
  else report(`${path}.type`, 'expected stdio | http');
};

const root = shape({
  $schema: text, smallModel: text, defaultAgent: text, theme: text,
  model: scalar('provider/model', v => typeof v === 'string' && v.includes('/') &&
    v.split('/').every(part => part.trim().length > 0)),
  providers,
  permissions: list(shape({ tool: text, pattern: text, action: choice('allow', 'ask', 'deny') }, 'tool', 'action')),
  mode: choice('plan', 'build', 'auto'), motion: choice('auto', 'full', 'reduced', 'off'),
  command: dictionary(shape({ template: text, description: text, agent: text, model: text }, 'template')),
  keybinds: strings, instructions: list(text), mcp: dictionary(server),
  tui: shape({ sidebar: choice('auto', 'show', 'hide'), scrollSpeed: numeric, plain: bool }),
  compaction: shape({ auto: bool, threshold: scalar('number in (0, 1]', v => typeof v === 'number' && v > 0 && v <= 1), reserveTokens: numeric }),
} satisfies Record<keyof FlakeConfig, Check>);

export function validateConfig(value: unknown, source: string) {
  const errors: ConfigError[] = [];
  root(value, '', (path, message) => errors.push({ path: path || '$', message: `${source}: ${message}` }));
  const config: FlakeConfig = errors.length ? {} : value as FlakeConfig;
  return { config, errors };
}

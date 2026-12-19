import { tirionProvider } from './providers/tirion.ts';
import { withRateLimits, type RateLimitOptions } from './rate-limit.ts';
import { readFileSync } from 'node:fs';
import {
  AnthropicMessagesProvider, ChatCompletionsCompatibleProvider, createRetryingModelProvider, type ModelProvider,
} from '@future-agi/omega-core';
import { scriptedModel, type ScriptedTurn } from '@future-agi/omega-core/testing';
import { isRecord, type FlakeConfig } from '../config/schema.ts';
import { PRESETS } from './providers/presets.ts';

export { PRESETS };
export const DEFAULT_MODEL_GUIDANCE = 'Set a provider API key or configure a model such as ollama/llama3.2.';

function own<T>(record: Readonly<Record<string, T>> | undefined, key: string) {
  return record && Object.hasOwn(record, key) ? record[key] : undefined;
}

function providerSettings(id: string, config: FlakeConfig, env: NodeJS.ProcessEnv) {
  const settings = { ...own(PRESETS, id), ...own(config.providers, id) };
  const apiKeyEnv = settings.apiKeyEnv ?? (settings.type === 'anthropic' ? 'ANTHROPIC_API_KEY' : undefined);
  const apiKey = apiKeyEnv ? own(env, apiKeyEnv)?.trim() || undefined : undefined;
  const baseUrl = settings.baseUrl ?? (settings.type === 'anthropic' ? 'https://api.anthropic.com' : '');
  return { ...settings, apiKeyEnv, apiKey, baseUrl };
}

export function isGeminiEndpoint(baseUrl: string) {
  try {
    return new URL(baseUrl).hostname === "generativelanguage.googleapis.com";
  } catch {
    return false;
  }
}

function splitRef(ref: string) {
  const slash = ref.indexOf('/');
  const providerId = ref.slice(0, slash);
  const modelId = ref.slice(slash + 1);
  if (slash < 1 || !modelId.split('/').every(part => part.trim()) || !providerId.trim() ||
      /[\x00-\x1f\x7f]/.test(ref)) {
    throw new RangeError('Expected model reference provider/model');
  }
  return { providerId, modelId };
}

function httpBaseUrl(baseUrl: string) {
  const url = URL.parse(baseUrl);
  if (!url || (url.protocol !== 'https:' && url.protocol !== 'http:') ||
      url.username || url.password || url.search || url.hash) {
    throw new Error('Expected an HTTP(S) provider base URL without credentials, query, or fragment');
  }
  const href = url.href;
  let end = href.length;
  while (href[end - 1] === '/') end--;
  return href.slice(0, end);
}

export function resolveModel(ref: string, config: FlakeConfig, env: NodeJS.ProcessEnv) {
  const { providerId, modelId } = splitRef(ref);
  const settings = providerSettings(providerId, config, env);
  const { type, apiKey, apiKeyEnv, headers = {}, script } = settings;
  if (!type) throw new RangeError('Unknown provider or missing provider type');
  if (apiKeyEnv && !apiKey) throw new Error(`Missing API key. Set ${apiKeyEnv}.`);
  const baseUrl = type === 'openai-compatible' || type === 'anthropic'
    ? httpBaseUrl(settings.baseUrl) : settings.baseUrl;
  const { contextWindow, maxOutput, inputCostPerMTok, outputCostPerMTok } = own(settings.models, modelId) ?? {};
  const pricing = inputCostPerMTok === undefined && outputCostPerMTok === undefined ? undefined
    : { inputCostPerMTok, outputCostPerMTok };
  return { providerId, modelId, ref, type, baseUrl, apiKey, headers, contextWindow, maxOutput, pricing, script };
}

export function pickDefaultModel(config: FlakeConfig, env: NodeJS.ProcessEnv): string | null {
  if (config.model) return config.model;
  for (const [id, preset] of Object.entries(PRESETS)) {
    if (preset.apiKeyEnv && providerSettings(id, config, env).apiKey) return `${id}/${preset.model}`;
  }
  return null;
}

function scriptedTurns(script: string | undefined): ScriptedTurn[] {
  if (script === undefined) return ['The scripted provider is offline.'];
  let turns: unknown;
  try {
    turns = JSON.parse(readFileSync(script, 'utf8'));
  } catch {
    throw new Error('Cannot read scripted provider turns as JSON');
  }
  if (!Array.isArray(turns) || !turns.length || !turns.every(turn => typeof turn === 'string' || isRecord(turn))) {
    throw new Error('Scripted provider expects a nonempty array of strings or Omega reply objects');
  }
  return turns as ScriptedTurn[];
}

export function createProvider(resolved: ReturnType<typeof resolveModel>, cwd = process.cwd(),
  rateLimits?: RateLimitOptions): ModelProvider {
  const { type, ref: id, modelId: model, baseUrl, apiKey, headers: defaultHeaders, script } = resolved;
  let provider: ModelProvider;
  switch (type) {
    case 'openai-compatible':
      // Gemini thinking models reject replayed tool calls without a thought signature; Omega supplies Google's placeholder.
      provider = new ChatCompletionsCompatibleProvider({ id, model, baseUrl, apiKey, defaultHeaders,
        thoughtSignatureFallback: isGeminiEndpoint(baseUrl) });
      break;
    case 'anthropic':
      if (!apiKey) throw new Error('Anthropic requires an API key');
      provider = new AnthropicMessagesProvider({ id, model, baseUrl, defaultHeaders, authMode: 'apiKey', token: () => apiKey });
      break;
    case 'scripted':
      provider = scriptedModel({ id, turns: scriptedTurns(script), stream: true });
      break;
    case 'tirion':
      return tirionProvider(id, cwd);
  }
  return createRetryingModelProvider(withRateLimits(provider, undefined, rateLimits), { maxRetries: 6, totalRetryBudgetMs: 120_000 });
}

type ModelRow = {
  ref: string;
  provider: string;
  hasKey: boolean;
  needsKey: boolean;
  contextWindow?: number;
  source: 'preset' | 'config' | 'remote';
  error?: string;
};

// Gemini and some gateways list ids as "models/<id>"; the chat endpoint takes the bare id.
function stripModelsPrefix(id: string) {
  return id.startsWith("models/") ? id.slice("models/".length) : id;
}

async function remoteModels(baseUrl: string, apiKey: string, defaultHeaders: Record<string, string> | undefined,
  fetch: typeof globalThis.fetch, timeoutMs: number): Promise<string[] | string> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<string>(resolve => {
    timer = setTimeout(() => {
      resolve('Model discovery timed out');
      controller.abort();
    }, timeoutMs);
  });
  const request = async () => {
    const headers = new Headers(defaultHeaders);
    headers.set('Authorization', `Bearer ${apiKey}`);
    const response = await fetch(`${httpBaseUrl(baseUrl)}/models`, {
      method: 'GET', headers, signal: controller.signal, redirect: 'error',
    });
    if (!response.ok) {
      await response.body?.cancel();
      return `Model discovery returned HTTP ${response.status}`;
    }
    const body: unknown = await response.json();
    if (!isRecord(body) || !Array.isArray(body.data)) return 'Invalid model discovery response';
    return body.data.flatMap(item => isRecord(item) && typeof item.id === 'string' &&
      item.id.split('/').every(part => part.trim()) && !/[\x00-\x1f\x7f]/.test(item.id) &&
      !item.id.includes(apiKey) ? [stripModelsPrefix(item.id)] : []);
  };
  try {
    return await Promise.race([request(), timeout]);
  } catch {
    return 'Model discovery request failed';
  } finally {
    clearTimeout(timer);
  }
}

export async function listModels(config: FlakeConfig, env: NodeJS.ProcessEnv,
  { remote = false, fetch = globalThis.fetch, timeoutMs = 4000 } = {}): Promise<ModelRow[]> {
  const providers = new Set([...Object.keys(PRESETS), ...Object.keys(config.providers ?? {})]);
  const selected = config.model;
  const groups = await Promise.all(Array.from(providers, async provider => {
    const { apiKey, apiKeyEnv, baseUrl, headers, models, type } = providerSettings(provider, config, env);
    const hasKey = !!apiKey;
    const needsKey = !!apiKeyEnv;
    const rows = new Map<string, ModelRow>();
    for (const [id, model] of Object.entries(models ?? {})) {
      rows.set(id, { ref: `${provider}/${id}`, provider, hasKey, needsKey, contextWindow: model.contextWindow, source: 'config' });
    }
    const preset = own(PRESETS, provider);
    if (preset && !rows.has(preset.model)) {
      rows.set(preset.model, { ref: `${provider}/${preset.model}`, provider, hasKey, needsKey, source: 'preset' });
    }
    if (selected?.startsWith(`${provider}/`)) {
      const id = selected.slice(provider.length + 1);
      if (!rows.has(id)) rows.set(id, { ref: selected, provider, hasKey, needsKey, source: 'config' });
    }
    if (remote && type === 'openai-compatible' && apiKey) {
      const result = await remoteModels(baseUrl, apiKey, headers, fetch, timeoutMs);
      if (typeof result === 'string') {
        const first = rows.values().next().value;
        if (first) first.error = result;
        else rows.set('', { ref: provider, provider, hasKey, needsKey, source: 'config', error: result });
      } else {
        for (const id of result) {
          if (!rows.has(id)) rows.set(id, { ref: `${provider}/${id}`, provider, hasKey, needsKey, source: 'remote' });
        }
      }
    }
    return [...rows.values()];
  }));
  return groups.flat().sort((a, b) => a.ref.localeCompare(b.ref));
}

import { setTimeout as sleep } from 'node:timers/promises';
import { markModelTransportFinal, modelErrorHttpStatus, type ModelProvider } from '@future-agi/omega-core';
import { isRecord } from '../config/schema.ts';

type Wait = (ms: number, signal?: AbortSignal) => Promise<void>;

export type RateLimitOptions = { random?: () => number };

const waitCap = 60_000;

export function retryHintMs(message: string) {
  const hint = /try again in (?:(\d+)h)?(?:(\d+)m)?(?:(\d+(?:\.\d+)?)s)?\b/i.exec(message);
  if (!hint) return 0;
  const [, hours = '0', minutes = '0', seconds = '0'] = hint;
  return Number(hours) * 3_600_000 + Number(minutes) * 60_000 + Number(seconds) * 1000;
}

function quotaError(provider: string, message: string, ms: number, remaining: number) {
  const seconds = Math.ceil(ms / 1000);
  const duration = [Math.trunc(seconds / 3600), Math.trunc(seconds / 60) % 60, seconds % 60]
    .map((value, index) => value ? value + 'hms'.charAt(index) : '').join('');
  const limit = /\b(?:tokens|requests) per (?:minute|hour|day)\b/i.exec(message)?.[0];
  const detail = limit ? ` (limit type: ${limit.toLowerCase()})` : '';
  const budget = remaining === 0 ? ' (retry budget exhausted)' : '';
  return markModelTransportFinal(new Error(`rate limited by ${provider}: quota resets in ${duration}${detail}${budget}`), true);
}

function rateDelay(error: unknown, attempt: number, provider: string, remaining: number, random: () => number) {
  const status = modelErrorHttpStatus(error);
  const fields = isRecord(error) ? error : {};
  const message = String(fields.message ?? error);
  const label = [fields.code, fields.errorType, message].join(' ');
  if (status === undefined ? !/rate[ _-]?limit|\b429\b/i.test(label) : status !== 429) return;
  // Omega converts both numeric and HTTP-date Retry-After headers to milliseconds.
  const requested = typeof fields.retryAfterMs === 'number' && fields.retryAfterMs > 0
    ? fields.retryAfterMs : retryHintMs(message);
  if (requested > Math.min(waitCap, remaining)) throw quotaError(provider, message, requested, remaining);
  const base = requested > 0 ? requested : 1000 * 2 ** attempt;
  return Math.min(waitCap, Math.ceil(base + random() * 500));
}

function retryWait(provider: string, wait: Wait, random: () => number, signal?: AbortSignal) {
  let remaining = 180_000;
  let attempt = 0;
  return async (error: unknown) => {
    signal?.throwIfAborted();
    const ms = rateDelay(error, attempt++, provider, remaining, random);
    if (ms === undefined) throw error;
    if (ms > remaining) {
      throw markModelTransportFinal(new Error('Provider rate limit retry budget exhausted (180s).'), true);
    }
    remaining -= ms;
    process.stderr.write(`rate limited, retrying in ${Math.round(ms / 1000)}s\n`);
    await wait(ms, signal);
    signal?.throwIfAborted();
  };
}

// Keep Omega's transport retries for other failures. Never restart the agent or replay streamed output.
export function withRateLimits(provider: ModelProvider,
  wait: Wait = (ms, signal) => sleep(ms, undefined, { signal }),
  { random = Math.random }: RateLimitOptions = {}): ModelProvider {
  return retryRequests(provider, request => {
    const waitForQuota = retryWait(provider.id, wait, random, request.signal);
    return async error => {
      await waitForQuota(error);
      return request;
    };
  });
}

type Request = Parameters<ModelProvider['generate']>[0];
type Retry = (error: unknown, current: Request) => Promise<Request>;

export function retryRequests(provider: ModelProvider, prepare: (request: Request) => Retry,
  { allowStreamMetadata = false } = {}): ModelProvider {
  const wrapped: ModelProvider = Object.create(provider);
  wrapped.generate = async request => {
    const retry = prepare(request);
    for (;;) {
      try {
        return await provider.generate(request);
      } catch (error) {
        request = await retry(error, request);
      }
    }
  };
  const stream = provider.stream?.bind(provider);
  if (stream) wrapped.stream = async function* (request) {
    const retry = prepare(request);
    let emitted = false;
    for (;;) {
      try {
        for await (const event of stream(request)) {
          if (!allowStreamMetadata || (event.kind !== 'model.stream.started' && event.kind !== 'model.stream.raw')) emitted = true;
          yield event;
        }
        return;
      } catch (error) {
        if (emitted) throw error;
        request = await retry(error, request);
      }
    }
  };
  return wrapped;
}

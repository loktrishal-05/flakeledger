import { setTimeout as sleep } from 'node:timers/promises';
import { markModelTransportFinal, modelErrorHttpStatus, type ModelProvider } from '@future-agi/omega-core';
import { isRecord } from '../config/schema.ts';

type Wait = (ms: number, signal?: AbortSignal) => Promise<void>;

function rateDelay(error: unknown, attempt: number) {
  const status = modelErrorHttpStatus(error);
  const fields = isRecord(error) ? error : {};
  const message = String(fields.message ?? error);
  const label = [fields.code, fields.errorType, message].join(' ');
  if (status === undefined ? !/rate[ _-]?limit|\b429\b/i.test(label) : status !== 429) return;
  // Omega converts both numeric and HTTP-date Retry-After headers to milliseconds.
  const hint = /try again in (\d+(?:\.\d+)?)s/i.exec(message);
  const requested = typeof fields.retryAfterMs === 'number' ? fields.retryAfterMs : Number(hint?.[1]) * 1000;
  const base = requested > 0 ? requested : 1000 * 2 ** attempt;
  return Math.min(60_000, Math.ceil(base + Math.random() * 500));
}

function retryWait(wait: Wait, signal?: AbortSignal) {
  let remaining = 180_000;
  let attempt = 0;
  return async (error: unknown) => {
    signal?.throwIfAborted();
    const ms = rateDelay(error, attempt++);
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
  wait: Wait = (ms, signal) => sleep(ms, undefined, { signal })): ModelProvider {
  const wrapped: ModelProvider = Object.create(provider);
  wrapped.generate = async request => {
    const retry = retryWait(wait, request.signal);
    for (;;) {
      try {
        return await provider.generate(request);
      } catch (error) {
        await retry(error);
      }
    }
  };
  const stream = provider.stream?.bind(provider);
  if (stream) wrapped.stream = async function* (request) {
    const retry = retryWait(wait, request.signal);
    let emitted = false;
    for (;;) {
      try {
        for await (const event of stream(request)) {
          emitted = true;
          yield event;
        }
        return;
      } catch (error) {
        if (emitted) throw error;
        await retry(error);
      }
    }
  };
  return wrapped;
}

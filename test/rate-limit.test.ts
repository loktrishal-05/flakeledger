import assert from 'node:assert/strict';
import test from 'node:test';
import { type ModelProvider, type ModelRequest } from '@future-agi/omega-core';
import { mulberry32 } from '../fixture/rng.ts';
import { retryHintMs, withRateLimits } from '../src/agent/rate-limit.ts';
import { createProvider, resolveModel } from '../src/agent/providers.ts';

const request: ModelRequest = {
  agent: { id: 'test', name: 'Test', model: 'fake', instructions: 'Test' },
  modalities: ['text'], messages: [], tools: [],
};

const fixedRandom = () => 0.5;

function fake(failures: number, fields: object, wait?: Parameters<typeof withRateLimits>[1],
  random = fixedRandom) {
  let calls = 0;
  const waits: number[] = [];
  function check() {
    if (++calls <= failures) throw Object.assign(new Error('Please try again in 9.2175s'), fields);
  }
  const provider: ModelProvider = {
    id: 'fake', supports: ['text'],
    async generate() {
      check();
      return { content: 'ok' };
    },
    async *stream() {
      check();
      yield { kind: 'model.stream.delta', content: 'ok' };
    },
  };
  const model = withRateLimits(provider, wait ?? (async ms => { waits.push(ms); }), { random });
  return { model, waits, calls: () => calls };
}

test('Groq stream waits for fractional seconds before retrying each refusal', async () => {
  const { model, waits } = fake(2, { status: 429, code: 'rate_limit_exceeded' });
  const events = [];
  for await (const event of model.stream!(request)) events.push(event);
  assert.equal(events[0]?.content, 'ok');
  assert.deepEqual(waits, [9468, 9468]);
});

test('rate limit code without status honors Omega Retry-After over message', async () => {
  const { model, waits } = fake(1, { code: 'rate_limit', retryAfterMs: 12000 });
  assert.equal((await model.generate(request)).content, 'ok');
  assert.deepEqual(waits, [12250]);
});

test('seeded jitter adds between 0 and 500 ms per retry', async () => {
  const seed = 404;
  const { model, waits } = fake(32, { status: 429, retryAfterMs: 1000 }, undefined, mulberry32(seed));
  await model.generate(request);
  assert.equal(waits.length, 32);
  const replay = mulberry32(seed);
  for (const ms of waits) {
    assert.ok(ms >= 1000 && ms <= 1500);
    assert.equal(ms - 1000, Math.ceil(replay() * 500));
  }
});

test('parses provider retry durations in milliseconds', () => {
  for (const [duration, ms] of [
    ['9.2175s', 9217.5], ['14m24s', 864000], ['1h2m', 3720000], ['2m', 120000], ['invalid', 0],
  ] as const) {
    assert.equal(retryHintMs(`Please try again in ${duration}.`), ms);
  }
});

test('oversized hints fail on the first refusal without sleeping', async () => {
  for (const [retryAfterMs, message, expected] of [
    [864000, 'Requests per day', '14m24s (limit type: requests per day)'],
    [90000, '', '1m30s'],
    [undefined, 'Tokens per minute. Try again in 1h2m.', '1h2m (limit type: tokens per minute)'],
  ] as const) {
    const { model, waits, calls } = fake(1, { status: 429, retryAfterMs, message });
    await assert.rejects(model.generate(request), { message: `rate limited by fake: quota resets in ${expected}` });
    assert.deepEqual(waits, []);
    assert.equal(calls(), 1);
  }
});

test('rejects a hint below the cap when it exceeds the remaining budget', async () => {
  const { model, waits } = fake(4, { status: 429, retryAfterMs: 50000 });
  await assert.rejects(model.generate(request), /quota resets in 50s/);
  assert.equal(waits.length, 3);
});

test('caps each wait and stops at 180 seconds', async () => {
  const { model, waits } = fake(10, { status: 429, retryAfterMs: 60000 });
  await assert.rejects(model.generate(request), /budget exhausted/);
  assert.deepEqual(waits, [60000, 60000, 60000]);
});

test('abort cancels pending backoff', async () => {
  const controller = new AbortController();
  const { model, calls } = fake(2, { status: 429 }, async (_, signal) => {
    assert.equal(signal, controller.signal);
    controller.abort();
  });
  await assert.rejects(model.generate({ ...request, signal: controller.signal }), { name: 'AbortError' });
  assert.equal(calls(), 1);
});

test('401 overrides rate limit wording', async () => {
  const { model, calls } = fake(1, { status: 401, code: 'rate_limit' });
  await assert.rejects(model.generate(request), { status: 401 });
  assert.equal(calls(), 1);
});

test('Omega HTTP 429 reaches abortable backoff before a stream starts', async t => {
  const controller = new AbortController();
  const fetch = t.mock.method(globalThis, 'fetch', async () =>
    new Response('rate_limit_exceeded', { status: 429, headers: { 'Retry-After': '9' } }));
  const progress = t.mock.method(process.stderr, 'write', (line: string) => {
    if (line.includes('rate limited')) setImmediate(() => controller.abort());
    return true;
  });
  const model = createProvider(resolveModel('ollama/test', {}, {}), undefined, { random: fixedRandom });
  const stream = model.stream!({ ...request, signal: controller.signal });
  await assert.rejects(stream[Symbol.asyncIterator]().next(), { name: 'AbortError' });
  assert.equal(fetch.mock.callCount(), 1);
  assert.match(String(progress.mock.calls[0]?.arguments[0]), /retrying in 9s/);
});

import assert from 'node:assert/strict';
import { homedir } from 'node:os';
import test from 'node:test';
import { decodeEvents, encodeEvent, EVENT_TYPES, isAgentEvent, makeEvent } from '../src/agent/events.ts';

const base = { sessionId: 'session-1', at: '2026-12-17T00:00:00.000Z', turn: 1 };
const beforeTurn = { ...base, turn: 0 };
const delta = { messageId: 'message-1', text: 'Line one\nLine two' };
const tool = { callId: 'call-1', tool: 'read' };
const verify = { target: 'checks' };
const candidateHash = 'ab'.repeat(32);

const cases = [
  [makeEvent('session.start', beforeTurn, { cwd: '.', model: 'test', agent: 'builder', mode: 'build',
    title: 'Session', parentId: 'previous', forkedAtTurn: 3 }), { mode: 'invalid' }],
  [makeEvent('turn.start', base, { prompt: 'Review this', files: ['src/file.ts'] }), { prompt: 1 }],
  [makeEvent('text.delta', base, delta), { messageId: null }],
  [makeEvent('reasoning.delta', base, delta), { text: false }],
  [makeEvent('message.end', base, { ...delta, role: 'assistant' }), { role: 'user' }],
  [makeEvent('tool.call', base, { ...tool, input: null, title: 'Read a file' }), { tool: 1 }],
  [makeEvent('tool.approval', base, { ...tool, decision: 'allow-once', reason: 'Requested', rule: 'Read' }),
    { decision: 'allow' }],
  [makeEvent('tool.progress', base, { callId: tool.callId, text: 'Reading' }), { callId: null }],
  [makeEvent('tool.result', base, { callId: tool.callId, ok: true, output: 'Hello', durationMs: 2,
    truncated: false, meta: { lines: 1 } }), { ok: 'yes' }],
  [makeEvent('file.changed', base, { path: 'src/file.ts', kind: 'added', additions: 3, deletions: 0 }),
    { kind: 'renamed' }],
  [makeEvent('usage', base, { model: 'test', inputTokens: 9, outputTokens: 3, cacheReadTokens: 0,
    costUsd: 0.01, contextTokens: 9, contextWindow: 100 }), { inputTokens: '9' }],
  [makeEvent('todo.update', base, { items: [{ id: '1', text: 'Read', status: 'active' }] }),
    { items: [{ id: '1', text: 'Read', status: 'waiting' }] }],
  [makeEvent('session.title', base, { title: 'Fix' }), { title: false }],
  [makeEvent('session.compacted', base, { before: 10, after: 3, summarized: true }), { summarized: 0 }],
  [makeEvent('compaction', base, { beforeTokens: 10, afterTokens: 3, summary: 'Shorter' }), { summary: null }],
  [makeEvent('snapshot', base, { ref: 'snapshot-1', files: 2 }), { files: Number.NaN }],
  [makeEvent('verify.start', base, verify), { target: 7 }],
  [makeEvent('verify.progress', base, { ...verify, done: 1, total: 2 }), { done: '1' }],
  [makeEvent('verify.end', base, { ...verify, verdict: 'pass', receiptId: 'receipt-1' }), { verdict: 'ok' }],
  [makeEvent('verify.record', base, { at: base.at, command: 'npm test', exitCode: 0, candidateHash,
    candidateUnchanged: true }), { candidateUnchanged: 1 }, { exitCode: '0' }],
  [makeEvent('verify.status', base, { status: 'verified', candidateHash }), { candidateHash: undefined }, { status: 'pass' }],
  [makeEvent('turn.end', base, { reason: 'done', durationMs: 100 }), { reason: 'finished' }],
  [makeEvent('scope.warning', base, { message: 'Review scope' }), { message: 1 }],
  [makeEvent('review.verdict', base, { verdict: 'clear', message: 'No findings' }), { verdict: 'unknown' }],
  [makeEvent('error', base, { message: 'Retry', code: 'TIMEOUT', retryable: true }), { message: undefined }],
  [makeEvent('session.end', base, { reason: 'Done' }), { reason: 1 }],
] as const;

test('turn completion binds verification to the candidate', () => {
  const event = makeEvent('turn.end', base, { reason: 'done', durationMs: 1, verification: 'verified', candidateHash });
  assert.deepEqual(decodeEvents(encodeEvent(event)).events, [event]);
  assert.equal(isAgentEvent({ ...event, candidateHash: undefined }), false);
  assert.equal(isAgentEvent({ ...event, verification: 'unverified', candidateHash: undefined }), true);
});

test('EVENT_TYPES lists every supported event once', () => {
  assert.deepEqual(EVENT_TYPES, cases.map(([event]) => event.type));
});

test('completion event hashes and optional turn verification are validated', () => {
  const status = makeEvent('verify.status', base, { status: 'unverified' });
  const end = makeEvent('turn.end', base, { reason: 'done', durationMs: 100, verification: 'failed', candidateHash });
  for (const event of [status, end]) {
    assert.ok(isAgentEvent(event));
    assert.equal(isAgentEvent({ ...event, candidateHash: 'bad' }), false);
  }
  assert.equal(isAgentEvent({ ...end, verification: 'passed' }), false);
  assert.equal(isAgentEvent({ ...end, candidateHash: undefined }), false);
  assert.equal(isAgentEvent({ ...status, status: 'verified' }), false);
});

for (const [event, ...invalidPayloads] of cases) {
  test(`${event.type} round-trips and rejects an invalid payload`, () => {
    assert.equal(isAgentEvent(event), true);
    for (const invalid of invalidPayloads) {
      assert.equal(isAgentEvent({ ...event, ...invalid }), false);
    }
    const line = encodeEvent(event);
    assert.equal(line.indexOf('\n'), line.length - 1);
    assert.deepEqual(decodeEvents(line), { events: [event], errors: [] });
  });
}

test('guard rejects malformed envelopes and invalid optional fields', () => {
  const event = makeEvent('turn.start', base, { prompt: 'Review' });
  for (const patch of [{ v: 2 }, { sessionId: 1 }, { at: null }, { at: '2026-12-17' },
    { at: '2026-25-17T00:00:00Z' }, { turn: -1 }, { turn: 1.5 }, { turn: '1' }, { type: null },
    { type: 'constructor' }, { type: 'unknown' }, { files: [3] }, { files: Array(1) }]) {
    assert.equal(isAgentEvent({ ...event, ...patch }), false);
  }
  for (const value of [null, 1, [], { type: 'turn.start' }]) assert.equal(isAgentEvent(value), false);
  assert.equal(isAgentEvent(event), true);
  assert.equal(isAgentEvent({ ...base, v: 1, type: 'tool.call', ...tool }), false);
});

test('decoder reports bad complete lines, keeps reading and tolerates a torn tail', () => {
  const first = makeEvent('text.delta', base, delta);
  const last = makeEvent('session.end', base, { reason: 'Done' });
  const text = `${encodeEvent(first).trimEnd()}\r\n{\n{}\n${encodeEvent(last)}{"type":`;
  assert.deepEqual(decodeEvents(text), { events: [first, last], errors: [
    { line: 2, message: 'Invalid JSON' }, { line: 3, message: 'Invalid agent event' },
  ] });
  assert.deepEqual(decodeEvents(encodeEvent(last).trimEnd()), { events: [last], errors: [] });
  assert.deepEqual(decodeEvents(''), { events: [], errors: [] });
});

test('encoding scrubs environment secrets before escaping JSON and redacts home paths', t => {
  const secret = 'fake-event-secret-"\\\nvalue';
  const original = process.env.FLAKELEDGER_TEST_SECRET;
  t.after(() => {
    if (original === undefined) delete process.env.FLAKELEDGER_TEST_SECRET;
    else process.env.FLAKELEDGER_TEST_SECRET = original;
  });
  process.env.FLAKELEDGER_TEST_SECRET = secret;

  const event = makeEvent('tool.call', base, {
    ...tool, input: [{ [secret]: `value ${secret}` }, homedir(), Object(secret)],
  });
  const line = encodeEvent(event);
  assert.equal(line.includes(JSON.stringify(secret).slice(1, -1)), false);
  assert.deepEqual(decodeEvents(line), {
    events: [{ ...event, input: [{ '[REDACTED]': 'value [REDACTED]' }, '~', '[REDACTED]'] }], errors: [],
  });
});

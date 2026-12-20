import test from 'node:test';
import assert from 'node:assert/strict';
import { makeEvent, type AgentEvent } from '../src/agent/events.ts';
import { matchesChanges, providerKey, reportJson, shapeResult } from '../scripts/e2e/live.ts';

const base = { sessionId: 'session', at: '2026-01-01T00:00:00.000Z', turn: 1 };
const stream = (...events: AgentEvent[]) => events.map(event => JSON.stringify(event)).join('\n') + '\n';
const start = makeEvent('turn.start', base, { prompt: 'private-key /home/example/private' });
const done = makeEvent('turn.end', base, { reason: 'done', durationMs: 10 });
const usage = makeEvent('usage', base, { model: 'private-key', inputTokens: 12, outputTokens: 8, costUsd: 0.01 });
const explanation = makeEvent('message.end', base, { role: 'assistant', messageId: 'answer', text: 'A private-key in /home/example' });

test('live result records measured usage and requires independent verification', () => {
  const stdout = stream(start, usage, usage, done);
  const result = shapeResult('off-by-one', stdout, true, 1.5);
  assert.deepEqual(result, { task: 'off-by-one', pass: true, turns: 1, tokens: 40, costUsd: 0.02, seconds: 1.5 });
  assert.equal(shapeResult('off-by-one', stdout, false, 1).pass, false);
  assert.equal(shapeResult('off-by-one', stream(start, usage), true, 1).pass, false);
  assert.equal(shapeResult('off-by-one', 'invalid\n' + stdout, true, 1).pass, false);
});

test('report omits raw paths, credentials and model content', () => {
  const result = shapeResult('explain', stream(start, usage, explanation, done), true, 1);
  const json = reportJson([result]);
  assert.equal(result.pass, true);
  assert.equal(shapeResult('explain', stream(start, usage, done), true, 1).pass, false);
  assert.deepEqual(JSON.parse(json), { tasks: [result] });
  assert.equal(json.includes('private-key'), false);
  assert.equal(json.includes('/home/example'), false);
});

test('missing usage and pricing remain unknown', () => {
  const missing = shapeResult('explain', '', false, 0);
  assert.equal(missing.tokens, null);
  assert.equal(missing.costUsd, null);
  const unpriced = makeEvent('usage', base, { model: 'test', inputTokens: 3, outputTokens: 2 });
  assert.equal(shapeResult('rename', stream(usage, unpriced, done), true, 1).costUsd, null);
});

test('provider key follows the preset and change checks require exact paths', () => {
  assert.equal(providerKey('groq/openai/gpt-oss-120b'), 'GROQ_API_KEY');
  assert.equal(providerKey('gemini/model'), 'GEMINI_API_KEY');
  assert.equal(providerKey('nvidia/nvidia/nemotron-3.5-lightning-30b-a3b'), 'NVIDIA_API_KEY');
  assert.equal(providerKey('ollama/model'), undefined);
  assert.throws(() => providerKey('unknown/model'));
  assert.throws(() => providerKey('groq'));
  assert.equal(matchesChanges(['b', 'a'], ['a', 'b']), true);
  assert.equal(matchesChanges(['a'], ['b']), false);
  assert.equal(matchesChanges(['a', 'b'], ['a']), false);
  assert.equal(matchesChanges([], []), true);
});

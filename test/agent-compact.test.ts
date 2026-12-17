import assert from 'node:assert/strict';
import test from 'node:test';
import type { Message } from '@future-agi/omega-core';
import { functionModel, scriptedModel } from '@future-agi/omega-core/testing';
import { compactHistory, pruneToolOutputs, shouldCompact } from '../src/agent/compact.ts';
import { EventBus } from '../src/agent/event-bus.ts';
import type { AgentEvent } from '../src/agent/events.ts';
import { AgentSession, type SessionOptions } from '../src/agent/session.ts';
import { ToolRegistry } from '../src/agent/tools/registry.ts';
import { validateConfig } from '../src/config/schema.ts';

const large = 'a'.repeat(3000);
const pair: Message[] = [
  { role: 'assistant', content: '', toolCalls: [{ id: 'c', name: 'read', arguments: {} }] },
  { role: 'tool', toolCallId: 'c', content: large },
];
const user: Message = { role: 'user', content: 'continue' };
const history: Message[] = [{ ...user, content: large }, ...pair, user, ...pair, user];

function setup(options: Partial<SessionOptions>, resume?: Message[]) {
  const bus = new EventBus();
  const events: AgentEvent[] = [];
  bus.on(event => events.push(event));
  const session = new AgentSession({ bus, model: scriptedModel({ turns: ['short'] }), registry: new ToolRegistry(),
    sessionId: 'compact', cwd: '.', modelRef: 'local', interactive: false, mode: 'plan', configRules: [],
    systemPrompt: 'Assist', ...options }, resume && { history: resume, turn: 3 });
  return { session, events };
}

test('pruning preserves recent turns and leaves original messages alone', () => {
  const next = pruneToolOutputs(history);
  assert.equal(next[2]?.content, '[output pruned: 3000 chars]');
  assert.equal(history[2]?.content, large);
  assert.deepEqual(next.slice(3), history.slice(3));
});

test('summary moves the cut back across a tool pair', async () => {
  const model = scriptedModel({ turns: ['Goal'] });
  const result = await compactHistory({ model, history, keepRecent: 2 });
  assert.equal(model.requests.length, 1);
  assert.deepEqual(result.history.slice(1), history.slice(3));
  assert.match(String(result.history[0]?.content), /^Summary of earlier conversation:/);
  assert.ok(result.after < result.before);
});

test('manual compaction reports savings', async () => {
  const { session, events } = setup({ contextWindow: 100 }, history);
  await session.compact();
  const event = events[0];
  assert.ok(event?.type === 'session.compacted' && event.summarized && event.after < event.before);
  assert.equal(session.history().length, 5);
});

test('auto runs only after a high usage turn ends', async () => {
  const model = scriptedModel({ stream: true, turns: [10, 90].map(inputTokens =>
    ({ content: 'ok', usage: { inputTokens, outputTokens: 1 } })) });
  const { session, events } = setup({ model, contextWindow: 100 });
  await session.turn('small');
  await session.turn('big');
  assert.deepEqual(events.filter(e => e.type === 'session.compacted').map(e => e.turn), [2]);
  assert.deepEqual(events.slice(-3).map(e => e.type), ['usage', 'turn.end', 'session.compacted']);
});

test('titles use one line or the first fifty prompt characters on failure', async () => {
  for (const fail of [false, true]) {
    const title = Promise.withResolvers<string>();
    let calls = 0;
    const model = functionModel({ stream: true, respond() {
      if (!calls++) return 'done';
      if (fail) throw new Error('offline');
      return 'Clean up tests\nmore';
    } });
    await setup({ model, onTitle: title.resolve }).session.turn(large);
    assert.equal(await title.promise, fail ? large.slice(0, 50) : 'Clean up tests');
  }
});

test('threshold validation and default', () => {
  for (const threshold of [0, 1.2, 'high', 0.75]) {
    const { errors } = validateConfig({ compaction: { threshold } }, 'test');
    assert.equal(errors.length, threshold === 0.75 ? 0 : 1);
  }
  assert.ok(shouldCompact({ contextTokens: 85, contextWindow: 100 }));
});

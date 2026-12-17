import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { makeEvent } from '../src/agent/events.ts';
import { SessionStore } from '../src/session/store.ts';
import { collectStats, formatStats, statsCommand } from '../src/session/stats.ts';

test('two projects across UTC days, model totals and project JSON', async t => {
  const root = mkdtempSync(join(tmpdir(), 'stats-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const store = new SessionStore(root);
  const today = new Date().setUTCHours(0, 0, 0, 0);
  for (const i of [0, 1]) {
    const cwd = i ? join(root, 'other') : root;
    const model = 'model-' + i;
    const at = new Date(today - i * 86400000).toISOString();
    const { id: sessionId } = await store.create(makeEvent('session.start', { sessionId: 'new', turn: 0, at },
      { cwd, model, agent: 'build', mode: 'build' }));
    const base = { sessionId, turn: 1, at };
    for (const event of [
      makeEvent('tool.call', base, { callId: 'one', tool: 'edit', input: {} }),
      makeEvent('file.changed', base, { path: 'file', kind: 'added', additions: 1, deletions: 0 }),
      makeEvent('usage', base, { model, inputTokens: 5 + i, outputTokens: 2, costUsd: 0.25 }),
      makeEvent('turn.end', base, { reason: 'done', durationMs: 10 }),
      makeEvent('session.title', base, { title: 'Test project' }),
    ]) await store.append(sessionId, event);
    assert.equal((await store.load(sessionId)).meta?.title, 'Test project');
  }
  const stats = await collectStats(store);
  const { sessions, turns, inputTokens, outputTokens, costUsd, filesChanged } = stats;
  assert.deepEqual([sessions, turns, inputTokens, outputTokens, costUsd, filesChanged], [2, 2, 11, 4, 0.5, 2]);
  assert.deepEqual(stats.toolCalls, { edit: 2 });
  assert.equal(stats.topModels[0]?.model, 'model-1');
  assert.deepEqual(Object.values(stats.perDay).map(row => row.inputTokens), [6, 5]);
  assert.equal((await collectStats(store, { days: 1 })).inputTokens, 5);
  await assert.rejects(collectStats(store, { days: 0 }), RangeError);
  const text = formatStats(stats, { ascii: false });
  assert.match(text, /^2 sessions · 2 turns/);
  assert.match(text, /█{12}$/m);
  assert.doesNotMatch(formatStats(stats, { ascii: true }), /[^\x00-\x7f]/u);
  assert.match(formatStats(stats, { ascii: true }), /#{12}$/m);
  const log = t.mock.method(console, 'log', () => {});
  assert.equal(await statsCommand(['--project', '--json', '--days', '2'], root, store), 0);
  const json = JSON.parse(log.mock.calls[0]!.arguments[0]);
  assert.equal(json.sessions, 1);
  assert.equal(json.inputTokens, 5);
  assert.equal(Object.keys(json.bySession).length, 1);
});

test('quiet days between active days still get a row', () => {
  const day = { turns: 1, inputTokens: 1000, outputTokens: 0, costUsd: 0 };
  const text = formatStats({ sessions: 1, turns: 2, inputTokens: 2000, outputTokens: 0, costUsd: 0, filesChanged: 1,
    perDay: { '2026-12-15': day, '2026-12-17': day }, topModels: [], toolCalls: {}, bySession: {} } as never, { ascii: true });
  assert.match(text, /^2026-12-16 +0 +0 +0 +\$0\.0000$/m);
  assert.match(text, /1 file changed/);
  assert.match(text, /Tools {2}none/);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { makeEvent, type AgentEvent } from '../src/agent/events.ts';
import { TuiApp } from '../src/tui/app/app.ts';
import { SessionView } from '../src/tui/app/session-view.ts';
import { Transcript } from '../src/tui/app/transcript.ts';

const base = { turn: 1, at: '2026-12-18T00:00:00Z', sessionId: 'session' };
const callId = 'cmd';
const messageId = 'reply';
const recorded: AgentEvent[] = [
  makeEvent('session.start', base, { cwd: '.', agent: 'build', model: 'local', mode: 'build' }),
  makeEvent('turn.start', base, { prompt: 'Inspect the project' }),
  makeEvent('reasoning.delta', base, { messageId, text: 'A thought\nHidden' }),
  ...['first', ' draft'].map(text => makeEvent('text.delta', base, { messageId, text })),
  makeEvent('message.end', base, { messageId, text: '**Answer**', role: 'assistant' }),
  makeEvent('file.changed', base, { kind: 'modified', path: 'code.ts', additions: 4, deletions: 1 }),
  makeEvent('todo.update', base, { items: [
    { id: 'a', status: 'active', text: 'Read source' }, { id: 'b', status: 'cancelled', text: 'Review' },
  ] }),
  makeEvent('verify.start', base, { target: 'unit', total: 10 }),
  makeEvent('verify.progress', base, { target: 'unit', done: 5 }),
  makeEvent('verify.end', base, { target: 'unit', done: 10, verdict: 'pass' }),
  makeEvent('error', base, { message: 'missing input' }),
  makeEvent('usage', base, { model: 'local', inputTokens: 9, outputTokens: 4, costUsd: 0.03, contextTokens: 25, contextWindow: 100 }),
  makeEvent('turn.end', base, { reason: 'done', durationMs: 2400 }),
];

function fixture(height = 25) {
  const view = new SessionView({ runTurn() {} });
  const app = TuiApp.headless(140, height, view);
  app.start();
  function screen(keys = '') {
    app.input(keys);
    app.advance();
    return app.terminal.toLines().join('\n');
  }
  return { view, screen, app };
}

test('recorded events merge streams and verification progress, replay into the sidebar and transcript', () => {
  const model = new Transcript();
  for (const event of recorded.slice(0, 5)) model.apply(event);
  assert.deepEqual(model.items.at(-1), { kind: 'assistant', text: 'first draft', messageId, streaming: true });
  for (const event of recorded.slice(5)) model.apply(event);
  assert.deepEqual(model.items.map(i => i.kind), ['user', 'reasoning', 'assistant', 'file', 'verify', 'error', 'summary']);
  const { view, screen } = fixture();
  view.reset(recorded);
  assert.deepEqual(view.transcript.items, model.items);
  const text = screen();
  for (const part of ['Thinking… A thought', 'Answer', 'code.ts +4 −1', 'Verify unit ██████████ pass', 'missing input',
    '2.4s · 13 tokens · $0.0300', '▶ Read source', '25%', '9 in  4 out', '14 events']) assert.ok(text.includes(part), part);
  assert.doesNotMatch(text, /Hidden|draft|chain verified/);
});

test('tool lifecycle, running progress, keyboard expansion and click collapse', () => {
  const { view, screen } = fixture();
  view.apply(makeEvent('tool.call', base, { tool: 'bash', callId, input: { command: 'list' }, title: 'List files' }));
  for (let i = 0; i < 4; i++) view.apply(makeEvent('tool.progress', base, { callId, text: `progress${i}` }));
  assert.match(screen(), /List files[^]*progress1[^]*progress3/);
  assert.doesNotMatch(screen(), /progress0/);
  const output = Array.from({ length: 15 }, (_, i) => `line-${i}`).join('\n');
  view.apply(makeEvent('tool.result', base, { callId, ok: true, output, durationMs: 50 }));
  assert.match(screen(), /List files ✓ 50ms/);
  assert.doesNotMatch(screen(), /line-|progress/);
  const expanded = screen('\x18d');
  assert.match(expanded, /\$ list[^]*line-3[^]*line-14/);
  assert.doesNotMatch(expanded, /line-2/);
  assert.doesNotMatch(screen('\x1b[<0;1;1M'), /line-/);
});

test('verification status is visible during correction and in the final summary', () => {
  const { view, screen } = fixture();
  view.apply(makeEvent('turn.start', base, { prompt: 'Update project' }));
  const candidateHash = 'a'.repeat(64);
  for (const status of ['unverified', 'stale', 'failed', 'verified'] as const) {
    view.apply(makeEvent('verify.status', base, { status, candidateHash }));
    assert.ok(screen().includes(`Verification: ${status}`));
    view.apply(makeEvent('turn.end', base, { reason: 'done', durationMs: 100, verification: status, candidateHash }));
    assert.ok(screen().includes(`done · verification: ${status}`));
    assert.doesNotMatch(screen(), new RegExp(`Verification: ${status}`));
  }
});

test('edit and patch cards use coloured diff lines, interrupted calls stop spinning', () => {
  const { view, screen, app } = fixture();
  for (const tool of ['edit', 'apply_patch']) {
    const patch = '-before\n+after';
    view.apply(makeEvent('tool.call', base, { tool, callId, input: { patch } }));
    view.apply(makeEvent('tool.result', base, { callId, ok: true, output: tool === 'edit' ? patch : 'modified', durationMs: 12 }));
    assert.match(screen('\x18d'), /-before[^]*\+after/);
    const row = tool === 'edit' ? 2 : 5;
    assert.equal(app.terminal.buffer.get(0, row)?.fg, app.ctx.palette.style('diffAdded').fg?.toLowerCase());
  }
  view.apply(makeEvent('tool.call', base, { callId, tool: 'read', input: {} }));
  view.apply(makeEvent('turn.end', base, { reason: 'cancelled', durationMs: 100 }));
  assert.match(screen(), /read ×/);
});

test('paging, mouse wheel, home and end suspend and resume follow', () => {
  const { view, screen } = fixture(7);
  const add = (i: number) => view.apply(makeEvent('error', base, { message: `row-${i}` }));
  for (let i = 0; i < 15; i++) add(i);
  assert.match(screen(), /row-14/);
  assert.doesNotMatch(screen('\x1b[5~'), /row-14/);
  add(15);
  assert.doesNotMatch(screen(), /row-15/);
  assert.match(screen('\x1b[1;5H'), /row-0/);
  assert.doesNotMatch(screen('\x1b[6~'), /row-0/);
  assert.match(screen('\x1b[1;5F'), /row-15/);
  assert.doesNotMatch(screen('\x1b[<64;2;2M'), /row-15/);
  assert.match(screen('\x1b[<65;2;2M'), /row-15/);
});


test('scope warnings are shown as advisory transcript items', () => {
  const { view, screen } = fixture();
  view.apply(makeEvent('scope.warning', base, { message: 'Lean change warning: review scope.' }));
  assert.deepEqual(view.transcript.items.at(-1), { kind: 'warning', text: 'Lean change warning: review scope.' });
  assert.match(screen(), /Lean change warning: review scope/);
});

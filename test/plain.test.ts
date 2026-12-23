import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { scriptedModel } from '@future-agi/omega-core/testing';
import { AgentSession } from '../src/agent/session.ts';
import { EventBus } from '../src/agent/event-bus.ts';
import { makeEvent } from '../src/agent/events.ts';
import { allTools, ToolRegistry } from '../src/agent/tools/registry.ts';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { startTui } from '../src/tui/app/index.ts';
import { PlainView } from '../src/tui/plain.ts';
import { SessionStore } from '../src/session/store.ts';

function streams() {
  const input = new PassThrough();
  const output = new PassThrough();
  let text = '';
  output.on('data', chunk => { text += chunk.toString(); });
  return { input, output, text: () => text };
}

test('plain scripted turn, continuation, commands and verified ledger', async t => {
  const root = mkdtempSync(join(tmpdir(), 'plain-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cwd = join(root, 'project');
  mkdirSync(cwd);
  const store = new SessionStore(join(root, 'data'));
  const script = join(root, 'script.json');
  writeFileSync(script, JSON.stringify(['Hello \u2603 \x1b[31mworld']));
  const io = streams();
  const done = startTui({ cwd, store, flags: { plain: true }, streams: io,
    config: { model: 'scripted/offline', mode: 'plan', providers: { scripted: { type: 'scripted', script } } } });
  io.input.end('/help\n/model scripted/offline\n/mode plan\nhello\\\nworld\n/verify\n/sessions\n/compact\n/new\n/exit\n');
  assert.equal(await done, 0);
  assert.match(io.text(), /Hello \? world/);
  assert.match(io.text(), /chain verified/);
  assert.match(io.text(), /\/undo/);
  assert.doesNotMatch(io.text(), /[^\x20-\x7e\n\t]/);
  const sessions = await store.list({ cwd });
  assert.equal(sessions.length, 2);
  const loaded = (await Promise.all(sessions.map(s => store.load(s.id)))).find(s => s.events.some(e => e.type === 'turn.start'))!;
  assert.ok(loaded.integrity.ok);
  const prompts = loaded.events.filter(e => e.type === 'turn.start').map(e => e.prompt);
  assert.deepEqual(prompts, ['hello\nworld']);
});

for (const [key, expected] of [['y', 'allow-once'], ['n', 'deny'], ['a', 'allow-session']] as const) {
  test('plain approval ' + key, async t => {
    const cwd = mkdtempSync(join(tmpdir(), 'plain-approval-'));
    t.after(() => rmSync(cwd, { recursive: true, force: true }));
    const io = streams();
    writeFileSync(join(cwd, 'note.txt'), 'before');
    const registry = new ToolRegistry();
    for (const tool of allTools()) registry.register(tool);
    const bus = new EventBus();
    const choices: string[] = [];
    const model = scriptedModel({ stream: true, turns: [
      { toolCalls: [{ id: 'edit', name: 'edit', arguments: { path: 'note.txt', oldString: 'before', newString: 'after' } }] },
      'finished', 'Checks still needed.',
    ] });
    const session = new AgentSession({ cwd, sessionId: 'plain', registry, model, modelRef: 'mock/test', bus,
      mode: 'build', configRules: [], interactive: true, systemPrompt: 'Help with code.',
      approve: req => view.approve(req) });
    const view = new PlainView({ runTurn: prompt => session.turn(prompt, { files: ['note.txt'] }) }, io);
    bus.on(event => {
      view.apply(event);
      if (event.type === 'tool.approval' && event.decision !== 'pending') choices.push(event.decision);
    });
    const done = view.start();
    io.input.end('go\n' + key + '\n/exit\n');
    assert.equal(await done, 0);
    assert.deepEqual(choices, [expected]);
    assert.ok(io.text().includes('Allow edit "note.txt" build mode sets ask for kind:edit ? [y]es once / [a]lways this session / [n]o: '));
    assert.equal(readFileSync(join(cwd, 'note.txt'), 'utf8'), key === 'n' ? 'before' : 'after');
    assert.match(io.text(), /\[tool\] edit note.txt/);
    if (key !== 'n') assert.match(io.text(), /-before[^]*\+after/);
    if (key !== 'n') assert.match(io.text(), /Verification: unverified/);
  });
}
test('plain interrupt cancels approval and second interrupt exits', async t => {
  const io = streams();
  let interrupted = 0;
  const view = new PlainView({ interrupt() { interrupted++; }, async runTurn() {
    assert.equal(await view.approve({ tool: 'bash', target: 'npm test', callId: 'call', input: {}, title: 'bash', reason: 'ask' }), 'deny');
  } }, io);
  const done = view.start();
  io.input.write('go\n');
  await t.waitFor(() => assert.match(io.text(), /Allow bash/), { timeout: 30_000 });
  io.input.write('\x03\n');
  await t.waitFor(() => assert.match(io.text(), /Interrupted/), { timeout: 30_000 });
  io.input.write('\x03\n');
  assert.equal(await done, 0);
  assert.equal(interrupted, 2);
});

test('plain undo and redo restore a scripted write turn', async t => {
  const root = mkdtempSync(join(tmpdir(), 'plain-timeline-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cwd = join(root, 'project');
  mkdirSync(cwd);
  const file = join(cwd, 'note.txt');
  const script = join(root, 'script.json');
  writeFileSync(script, JSON.stringify([
    { toolCalls: [{ id: 'write', name: 'write', arguments: { path: 'note.txt', content: 'hello\n' } }] },
    'finished', 'Checks still needed.',
  ]));
  const io = streams();
  const done = startTui({ cwd, store: new SessionStore(join(root, 'data')), flags: { plain: true }, streams: io,
    config: { model: 'scripted/offline', mode: 'build', providers: { scripted: { type: 'scripted', script } } } });
  io.input.end('create\ny\n/undo\n/redo\n/exit\n');
  assert.equal(await done, 0);
  assert.match(io.text(), /\+hello/);
  assert.match(io.text(), /undo turn 1/);
  assert.match(io.text(), /redo turn 1/);
  assert.equal(readFileSync(file, 'utf8'), 'hello\n');
});

test('plain verification events and final summaries display every status', () => {
  const io = streams();
  const view = new PlainView({ runTurn() {} }, io);
  const base = { sessionId: 'plain', turn: 1, at: '2026-12-18T00:00:00Z' };
  const candidateHash = 'a'.repeat(64);
  for (const status of ['unverified', 'stale', 'failed', 'verified'] as const) {
    view.apply(makeEvent('verify.status', base, { status, candidateHash }));
    const end = makeEvent('turn.end', base, { reason: 'done', durationMs: 1, verification: status, candidateHash });
    view.apply(end);
    assert.equal(io.text().split(`Verification: ${status}`).length, 2);
    view.apply(end);
    assert.equal(io.text().split(`Verification: ${status}`).length, 3);
  }
});

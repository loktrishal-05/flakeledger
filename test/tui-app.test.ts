import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { makeEvent } from '../src/agent/events.ts';
import { main } from '../src/cli.ts';
import { SessionStore } from '../src/session/store.ts';
import { TuiApp } from '../src/tui/app/app.ts';
import { projectApproval, startTui } from '../src/tui/app/index.ts';
import { SessionView, type SessionOptions } from '../src/tui/app/session-view.ts';

test('real scripted agent appends every turn, verifies, resumes and saves project-scoped decisions', async t => {
  const cwd = mkdtempSync(join(tmpdir(), 'b08-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const store = new SessionStore(cwd);
  const config = { model: 'scripted/offline' };
  await assert.rejects(startTui({ cwd, config, store, flags: { continue: true } }), /No session/);
  for (const continuing of [false, true]) {
    const ready = Promise.withResolvers<ReturnType<typeof TuiApp.headless>>();
    const run = startTui({ cwd, config, store, flags: { continue: continuing }, createApp(view) {
      const app = TuiApp.headless(140, 24, view);
      const start = app.start.bind(app);
      app.start = () => { ready.resolve(app); return start(); };
      return app;
    } });
    const app = await ready.promise;
    app.input('test prompt\r');
    await t.waitFor(() => {
      app.advance();
      const screen = app.terminal.toLines().join('\n');
      assert.match(screen, /The scripted provider is offline/);
      assert.match(screen, /chain verified/);
    });
    app.input('/exit\r');
    assert.equal(await run, 0);
  }
  const sessions = await store.list({ cwd });
  assert.equal(sessions.length, 1);
  const loaded = await store.load(sessions[0]!.id);
  assert.ok(loaded.integrity.ok);
  assert.deepEqual(loaded.events.filter(e => e.type === 'turn.end').map(e => e.turn), [1, 2]);
  const { view, screen } = setup();
  const saved = projectApproval(cwd, cwd, view, request);
  assert.match(screen(), /Approve edit/);
  screen('A');
  assert.equal(await saved, 'allow-always');
  assert.equal(await projectApproval(cwd, cwd, view, request), 'allow-once');
});

test('non-TTY gives exec guidance and rejects invalid session paths', async t => {
  const log = t.mock.method(console, 'log', () => {});
  t.mock.method(console, 'error', () => {});
  assert.equal(await main(['--agent', 'plan', '--motion=off', '-c']), 0);
  assert.match(log.mock.calls[0]!.arguments.join(' '), /flakeledger exec/);
  for (const args of [['--session', '../bad'], ['--mode', 'bad'], ['--motion', 'fast'], ['--model', 'bad']]) {
    assert.equal(await main(args), 2);
  }
});

const base = { sessionId: 'test', at: '2026-12-18T01:00:00Z', turn: 1 };
const request = { tool: 'edit', callId: '1', title: 'Edit', target: 'demo.ts', reason: 'ask',
  input: { path: 'demo.ts', oldString: 'old', newString: 'new' } };
function setup(options: Partial<SessionOptions> = {}) {
  const view = new SessionView({ model: 'mock/chat', runTurn() {}, ...options });
  const app = TuiApp.headless(140, 24, view);
  const done = app.start();
  const screen = (keys = '') => {
    if (keys) app.input(keys);
    app.advance();
    return app.terminal.toLines().join('\n');
  };
  return { app, done, screen, view };
}

test('streams into the virtual screen, coalesces frames and sleeps after completion', async () => {
  const turn = Promise.withResolvers<void>();
  const { app, view, screen } = setup({ runTurn(prompt, files) {
    assert.deepEqual(files, []);
    view.apply(makeEvent('turn.start', base, { prompt }));
    return turn.promise;
  } });
  assert.equal(app.pending(), false);
  app.advance(60000);
  assert.equal(app.frames, 1);
  assert.match(screen('Hello\r'), /❯ Hello/);
  const messageId = 'm';
  for (const text of ['An ', '**answer**']) view.apply(makeEvent('text.delta', base, { messageId, text }));
  assert.match(screen(), /An answer█/);
  assert.equal(app.frames, 3);
  app.advance(300);
  assert.match(screen(), /working .*esc to interrupt/);
  view.apply(makeEvent('message.end', base, { messageId, role: 'assistant', text: 'Final answer' }));
  turn.resolve();
  await turn.promise;
  assert.match(screen(), /Final answer/);
  assert.equal(app.pending(), false);
});

test('resize reflows, sidebar toggles, short status retains badge and dialogs dispatch first', () => {
  const { app, screen, view } = setup();
  assert.match(screen(), /MCP servers/);
  assert.doesNotMatch(screen('\x18b'), /MCP servers/);
  screen('\x18b');
  view.apply(makeEvent('message.end', base, { messageId: 'm', role: 'assistant', text: 'a '.repeat(49) + 'last' }));
  assert.match(screen().split('\n')[0]!, /last/);
  app.resize(100, 18);
  assert.doesNotMatch(screen(), /MCP servers/);
  assert.match(screen().split('\n')[1]!, /last/);
  assert.match(screen('\x10'), /Commands/);
  assert.doesNotMatch(screen('z'), /Commands/);
  assert.equal(view.promptEmpty(), true);
  assert.match(screen('\x1bOP'), /Help/);
  screen('x');
  assert.match(screen('\t'), /PLAN/);
  screen('\t');
  app.resize(19, 4);
  assert.match(screen('/mode plan\r'), /PLAN/);
  assert.match(screen('/mode auto\r'), /AUTO/);
  assert.doesNotMatch(screen('/clear\r'), /last/);
});

test('shows MCP health and opens the status dialog', () => {
  const { screen } = setup({ getMcpStatus: () => [
    { name: 'echo', type: 'local', status: 'connected', tools: 2 },
    { name: 'offline', type: 'remote', status: 'failed', tools: 0, error: 'Connection timed out' },
    { name: 'paused', type: 'local', status: 'disabled', tools: 0 },
  ] });
  const rendered = screen();
  assert.match(rendered, /● echo  2 tools/);
  assert.match(rendered, /× offline/);
  assert.match(rendered, /paused  disabled/);
  assert.doesNotMatch(rendered, /none configured/);
  assert.match(screen('/mcp\r'), /Connection timed out/);
});

for (const [key, decision] of [['y', 'allow-once'], ['n', 'deny'], ['a', 'allow-session'], ['A', 'allow-always']] as const) {
  test(`pending approval previews changes and resolves ${decision}`, async () => {
    const { view, screen } = setup();
    view.apply(makeEvent('tool.call', base, request));
    view.apply(makeEvent('tool.approval', base, { ...request, decision: 'pending' }));
    const choice = view.approve(request);
    assert.match(screen(), /Approve edit: "demo.ts"[^]*-old[^]*\+new[^]*\[y\] allow once[^]*\[n\] deny/);
    assert.doesNotMatch(screen(key), /Approve edit/);
    assert.equal(await choice, decision);
  });
}

test('esc interrupts, ctrl+c twice restores alternate screen, cursor and mouse', async () => {
  let count = 0;
  const { view, app, screen, done } = setup({ interrupt() { count++; } });
  const begin = () => view.apply(makeEvent('turn.start', base, { prompt: 'work' }));
  begin();
  assert.doesNotMatch(screen('\x1b'), /working/);
  begin();
  screen('\x03');
  assert.equal(count, 2);
  assert.ok(app.terminal.modes.has(1049));
  app.input('\x03');
  assert.equal(await done, 0);
  assert.deepEqual([...app.terminal.modes], [25]);
  assert.ok(app.output.at(-1)?.includes('\x1b[?1049l'));
  assert.equal(app.pending(), false);
});

test('commands delegate, errors expire and ctrl+d requires empty input', async () => {
  const seen: string[] = [];
  const { app, done, screen, view } = setup({ onCommand(name, args) { seen.push(`${name}:${args}`); } });
  for (const cmd of ['custom one two', 'sessions', 'compact', 'verify']) screen(`/${cmd}\r`);
  assert.deepEqual(seen, ['custom:one two', 'sessions:', 'compact:', 'verify:']);
  assert.match(screen('/model scripted/offline\r'), /scripted\/offline/);
  const old = app.ctx.palette;
  screen('/theme daybook\r');
  assert.notEqual(app.ctx.palette, old);
  assert.match(screen('/mode bad\r'), /Use \/mode/);
  app.advance(4000);
  assert.doesNotMatch(screen(), /Use \/mode/);
  screen('a\x04');
  assert.equal(view.editor.text, 'a');
  app.input('\x7f\x04');
  assert.equal(await done, 0);
});

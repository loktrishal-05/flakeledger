import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { functionModel, scriptedModel } from '@future-agi/omega-core/testing';
import { daybook } from '../src/tui/theme/builtin.ts';
import { makeEvent } from '../src/agent/events.ts';
import { main } from '../src/cli.ts';
import { SessionStore } from '../src/session/store.ts';
import { TuiApp } from '../src/tui/app/app.ts';
import { projectApproval, startTui } from '../src/tui/app/index.ts';
import { SessionView, type SessionOptions } from '../src/tui/app/session-view.ts';

async function launch(options: Parameters<typeof startTui>[0]) {
  const ready = Promise.withResolvers<ReturnType<typeof TuiApp.headless>>();
  const run = startTui({ ...options, createApp(view) {
    const app = TuiApp.headless(120, 36, view);
    const start = app.start.bind(app);
    app.start = () => { ready.resolve(app); return start(); };
    return app;
  } });
  void run.catch(ready.reject);
  const app = await ready.promise;
  const screen = (keys = '') => {
    app.input(keys);
    app.advance();
    return app.terminal.toLines().join('\n');
  };
  return { run, app, screen };
}

test('a second console on one session refuses a stale turn before calling the model', async t => {
  const cwd = mkdtempSync(join(tmpdir(), 'b08-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const store = new SessionStore(cwd);
  const { id } = await store.create({ cwd, model: 'scripted/offline', mode: 'build', agent: 'build' });
  const models = [0, 1].map(() => scriptedModel({ turns: ['answer'], stream: true }));
  const consoles = [];
  for (const model of models) consoles.push(await launch({ cwd, config: { model: 'scripted/offline' }, store,
    flags: { session: id }, provider: () => model }));
  const [first, second] = consoles as [typeof consoles[number], typeof consoles[number]];
  first.app.input('hello\r');
  await t.waitFor(() => assert.match(first.screen(), /chain verified/), { timeout: 10_000 });
  await t.waitFor(async () => assert.ok((await store.load(id)).events.some(e => e.type === 'turn.end')), { timeout: 10_000 });
  second.app.input('hello\r');
  await t.waitFor(() => assert.match(second.screen(), /Another console continued/), { timeout: 10_000 });
  assert.equal(models[1]!.requests.length, 0);
  for (const { app, run } of consoles) { app.input('/exit\r'); assert.equal(await run, 0); }
  assert.ok((await store.verify(id)).ok);
});

test('real scripted agent appends every turn, verifies, resumes and saves project-scoped decisions', async t => {
  const cwd = mkdtempSync(join(tmpdir(), 'b08-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const store = new SessionStore(cwd);
  const config = { model: 'scripted/offline' };
  await assert.rejects(startTui({ cwd, config, store, flags: { continue: true } }), /No session/);
  for (const continuing of [false, true]) {
    const { app, run } = await launch({ cwd, config, store, flags: { continue: continuing } });
    app.input('test prompt\r');
    await t.waitFor(() => {
      app.advance();
      const screen = app.terminal.toLines().join('\n');
      assert.match(screen, /The scripted provider is offline/);
      assert.match(screen, /chain verified/);
    }, { timeout: 30_000 });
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

function project(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'i01-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cwd = join(root, 'project');
  mkdirSync(cwd);
  const store = new SessionStore(join(root, 'data'));
  return { cwd, store, config: { model: 'scripted/offline' }, flags: { motion: 'off', theme: 'daybook' } };
}

const wait = { timeout: 30000, interval: 50 };

test('home uses flag colours, sleeps with motion off, and sends project instructions and files', async t => {
  const options = project(t);
  writeFileSync(join(options.cwd, 'AGENTS.md'), 'Use the project conventions.');
  writeFileSync(join(options.cwd, 'note.txt'), 'attached content');
  const model = functionModel({ stream: true, respond: request =>
    request.messages.at(-1)?.content === 'Write the title.' ? 'Inspect project conventions' : 'Understood' });
  const { app, run, screen } = await launch({
    ...options,
    provider: (_info, cwd) => {
      assert.equal(cwd, options.cwd);
      return model;
    },
  });
  assert.match(screen(), /proof before patches/);
  assert.equal(app.terminal.buffer.get(0, 34)?.fg, daybook.colors.accent.toLowerCase());
  app.advance(60000);
  assert.equal(app.pending(), false);
  assert.equal(app.frames, 1);
  assert.doesNotMatch(screen('Inspect @note.txt\r'), /proof before patches/);
  await t.waitFor(() => assert.match(screen(), /Understood[^]*chain verified/), wait);
  const messages = model.requests[0]!.messages;
  assert.equal(messages[0]!.role, 'system');
  assert.match(String(messages[0]!.content), /Use the project conventions/);
  assert.match(String(messages[1]!.content), /attached content/);
  screen('\tPlan now\r');
  await t.waitFor(() => assert.match(screen(), /chain verified/), wait);
  const title = model.requests.find(r => r.messages.at(-1)?.content === 'Write the title.');
  assert.match(String(title?.messages[0]?.content), /session title.*\n"Inspect @note.txt"/);
  const plan = model.requests.find(r => r.messages.at(-1)?.content === 'Plan now');
  assert.equal(plan?.messages[0]?.role, 'system');
  assert.match(String(plan.messages[0].content), /Read and plan only/);
  assert.match(String(plan.messages[0].content), /Use the project conventions/);
  screen('draft\x13');
  for (const [name, prompt] of [['history', 'Plan now'], ['stash', 'draft']] as const) {
    assert.ok(readFileSync(join(options.store.dataDir, `prompt-${name}.jsonl`), 'utf8').includes(prompt));
  }
  screen('\x18n');
  await t.waitFor(() => assert.match(screen(), /proof before patches/), wait);
  screen('\x18l');
  await t.waitFor(() => assert.ok(app.ctx.dialogs.isOpen), wait);
  screen('inspect\r');
  await t.waitFor(() => assert.match(screen(), /Understood[^]*chain verified/), wait);
  screen('/exit\r');
  assert.equal(await run, 0);
});

test('approved scripted edit is reversible from palette, leader and slash commands', async t => {
  const options = project(t);
  const file = join(options.cwd, 'demo.ts');
  writeFileSync(file, 'old');
  const model = scriptedModel({ stream: true, turns: [
    { toolCalls: [{ id: 'edit1', name: 'edit', arguments: request.input }] }, 'Updated demo.ts.', 'Checks still needed.',
  ] });
  const { run, screen, app } = await launch({ ...options, provider: () => model });
  assert.match(screen(), /proof before patches/);
  screen('Update @demo.ts\r');
  await t.waitFor(() => assert.match(screen(), /Approve edit/), wait);
  screen('y');
  await t.waitFor(() => assert.match(screen(), /Updated demo.ts.[^]*chain verified/), wait);
  assert.match(screen(), /verification: unverified/);
  assert.equal(readFileSync(file, 'utf8'), 'new');
  assert.match(screen('\x10'), /Command palette/);
  for (const keys of ['undo\r', '\x18r', '/undo\r']) {
    app.advance(6500);
    const redo = keys === '\x18r';
    screen(keys);
    await t.waitFor(() => {
      assert.equal(readFileSync(file, 'utf8'), redo ? 'new' : 'old');
      assert.match(screen(), redo ? /Redid turn 1 · 1 file  demo.ts/ : /Undid turn 1 · 1 file  demo.ts/);
    }, wait);
    if (keys === 'undo\r' && process.env.SHOW_TUI_SCREEN) {
      console.log(screen().split('\n').map((line, i) => `${i + 1}|${line.trimEnd()}`).join('\n'));
    }
  }
  screen('/exit\r');
  assert.equal(await run, 0);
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
  assert.equal(app.pending(), true);
  assert.match(screen(), /proof before patches/);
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

test('palette filters and remembers commands; help captures keys until Esc', async () => {
  const { app, screen, view } = setup();
  assert.match(screen(), /MCP servers/);
  assert.match(screen('\x10toggle side'), /Toggle sidebar/);
  screen('\r');
  await Promise.resolve();
  assert.doesNotMatch(screen(), /MCP servers/);
  assert.match(screen('\x10'), /Recent[^]*Toggle sidebar/);
  screen('\x1b');
  assert.match(screen('?'), /Keyboard shortcuts/);
  assert.doesNotMatch(screen('a\x1b'), /Keyboard shortcuts/);
  assert.ok(view.promptEmpty());
  assert.ok(screen().trimEnd().endsWith('ctrl+p commands'));
  app.stop();
});

test('editor expands receipts, ignores agent and email mentions and uses the multiline cursor', () => {
  const submissions: unknown[] = [];
  const { app, screen, view } = setup({ runTurn: (text, files) => { submissions.push([text, files]); } });
  const text = 'Inspect @a.ts @"two words" @@plan user@example.com\n' + 'x\n'.repeat(16);
  assert.match(screen(`\x1b[200~${text}\x1b[201~`), /pasted 18 lines/);
  screen('\r');
  assert.deepEqual(submissions, [[text, ['a.ts', 'two words']]]);
  screen(String.raw`Check @"a\"b" @a.ts @a.ts @"unfinished` + '\r');
  assert.deepEqual((submissions[1] as string[][])[1], ['a"b', 'a.ts']);
  screen('first\nsecond\x1b[D');
  assert.equal(view.editor.height(104), 2);
  assert.deepEqual(view.cursor(), { x: app.terminal.x, y: app.terminal.y });
  app.stop();
});

test('agent, model and theme dialogs apply selection and roll back preview on Escape', async t => {
  const refs: string[] = [];
  const { app, screen, view } = setup({ onModel: ref => refs.push(ref) });
  const select = async (keys: string, query: string) => {
    screen(keys);
    await t.waitFor(() => assert.ok(app.ctx.dialogs.isOpen), { timeout: 30_000 });
    screen(query + '\r');
    await new Promise(resolve => setImmediate(resolve));
  };
  await select('/agent\r', 'explore');
  assert.equal(view.agent, 'explore');
  assert.equal(view.mode, 'plan');
  await select('\x18m', 'scripted');
  assert.deepEqual(refs, ['scripted/offline']);
  screen('\x18tdaybook');
  assert.equal(app.ctx.theme.id, 'daybook');
  screen('\x1b');
  assert.equal(app.ctx.theme.id, 'night-shift');
  app.stop();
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
  assert.match(screen('\x10'), /Command palette/);
  assert.match(screen('z'), /Command palette/);
  assert.doesNotMatch(screen('\x1b'), /Command palette/);
  assert.equal(view.promptEmpty(), true);
  assert.match(screen('\x1bOP'), /Keyboard shortcuts/);
  screen('\x1b');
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
  assert.equal(view.editor.buffer.text(), 'a');
  app.input('\x7f\x04');
  assert.equal(await done, 0);
});

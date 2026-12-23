import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { functionModel, scriptedModel, type ScriptedModel } from '@future-agi/omega-core/testing';
import { EventBus } from '../src/agent/event-bus.ts';
import { isAgentEvent, type AgentEvent } from '../src/agent/events.ts';
import { AgentSession, type SessionOptions } from '../src/agent/session.ts';
import { allTools, ToolRegistry } from '../src/agent/tools/registry.ts';
import { main } from '../src/cli.ts';
import type { FlakeConfig } from '../src/config/schema.ts';
import { loadAgents } from '../src/ext/agents.ts';
import { SessionStore } from '../src/session/store.ts';
import { TuiApp } from '../src/tui/app/app.ts';
import { startTui } from '../src/tui/app/index.ts';
import { SessionView } from '../src/tui/app/session-view.ts';
import { Transcript } from '../src/tui/app/transcript.ts';
import type { AppContext } from '../src/tui/app/view.ts';

function fixture(t: TestContext) {
  const cwd = mkdtempSync(join(tmpdir(), 'flake-agents-'));
  const configDir = join(cwd, 'global');
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  function write(name: string, body: string) {
    const path = join(cwd, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, body);
  }
  return { cwd, configDir, write };
}

test('discovers global and project agents, applies config last, and protects built-ins', async t => {
  const { write, cwd, configDir } = fixture(t);
  const config = { agent: {
    review: { description: 'Config', model: 'mock/review' },
    explore: { mode: 'all', permission: 'auto', tools: ['write'], prompt: 'Explore carefully' },
  } } satisfies FlakeConfig;
  write('global/agents/review.md', '---\ndescription: Global\npermission: plan\n---\nGlobal prompt');
  write('global/agents/global.md', 'Global only');
  write('.flakeledger/agents/review.md', '---\ndescription: Project\nmode: primary\ntools: read, grep\n---\nProject prompt');
  write('.flakeledger/agents/nested/ignored.md', 'Ignored');
  write('global/config.json', JSON.stringify(config));
  const agents = await loadAgents({ cwd, configDir, config });
  const get = (name: string) => agents.find(agent => agent.id === name)!;
  assert.deepEqual(get('review'), { id: 'review', label: 'review', description: 'Config', mode: 'plan',
    scope: 'primary', tools: ['read', 'grep'], prompt: 'Project prompt', model: 'mock/review', color: 'accent' });
  assert.equal(get('global').prompt, 'Global only');
  assert.equal(get('ignored'), undefined);
  assert.equal(get('explore').mode, 'plan');
  assert.equal(get('explore').scope, 'subagent');
  assert.equal(get('explore').prompt, 'Explore carefully');
  assert.ok(!get('explore').tools.includes('write'));

  const previous = process.cwd();
  const env = process.env.FLAKELEDGER_CONFIG_DIR;
  const trust = process.env.FLAKELEDGER_TRUST_PROJECT;
  const log = t.mock.method(console, 'log', (_value: string) => undefined);
  try {
    process.chdir(cwd);
    process.env.FLAKELEDGER_CONFIG_DIR = configDir;
    process.env.FLAKELEDGER_TRUST_PROJECT = '1';
    assert.equal(await main(['agents', '--json']), 0);
    assert.equal(await main(['agents']), 0);
  } finally {
    process.chdir(previous);
    if (trust === undefined) delete process.env.FLAKELEDGER_TRUST_PROJECT;
    else process.env.FLAKELEDGER_TRUST_PROJECT = trust;
    if (env === undefined) delete process.env.FLAKELEDGER_CONFIG_DIR;
    else process.env.FLAKELEDGER_CONFIG_DIR = env;
  }
  const rows = JSON.parse(String(log.mock.calls[0]?.arguments[0]));
  assert.deepEqual(rows.find((row: { name: string }) => row.name === 'review'),
    { name: 'review', description: 'Config', model: 'mock/review', tools: ['read', 'grep'],
      permission: 'plan', mode: 'primary' });
  assert.match(String(log.mock.calls.at(-1)?.arguments[0]), /review/);
  write('.flakeledger/agents/bad.md', '---\npermission: invalid\n---');
  await assert.rejects(loadAgents({ cwd, configDir, config }), /expected plan/);
});

const delegate = (agent = 'worker') => call('task', { agent, prompt: 'Child prompt' });
function call(name: string, args: Record<string, string>) {
  return { toolCalls: [{ id: 'call', name, arguments: args }] };
}
const read = call('read', { path: 'note.txt' });
const write = call('write', { path: 'new.txt', content: 'written' });

async function setup(t: TestContext, parent: ScriptedModel, child: ScriptedModel, options: Partial<SessionOptions> = {}) {
  const { cwd, configDir, write } = fixture(t);
  write('note.txt', 'child tool output');
  const config: FlakeConfig = { agent: {
    worker: { mode: 'subagent', permission: 'auto', model: 'mock/worker', prompt: 'Worker instructions' },
    review: { mode: 'primary', permission: 'plan', tools: ['task', 'read'] },
  } };
  const agents = await loadAgents({ cwd, configDir, config });
  const bus = new EventBus();
  const events: AgentEvent[] = [];
  bus.on(event => events.push(event));
  t.after(() => assert.ok(events.every(isAgentEvent)));
  const registry = new ToolRegistry();
  for (const tool of allTools()) registry.register(tool);
  const session = new AgentSession({
    sessionId: 'parent', cwd, model: parent, modelRef: 'mock/parent', registry, bus,
    agents, resolveModel: modelRef => ({ model: child, modelRef }), mode: 'build', configRules: [],
    interactive: true, systemPrompt: 'Parent instructions', ...options,
  });
  return { session, events, cwd, agents, bus };
}

test('plan delegates using the tighter registry, and a child cannot delegate again', async t => {
  const parent = scriptedModel({ turns: [delegate(), 'parent done'] });
  const child = scriptedModel({ turns: [read, delegate(), write, 'child done'] });
  const { session, events } = await setup(t, parent, child, {
    configRules: [{ tool: '*', action: 'allow' }],
  });
  assert.equal((await session.turn('private parent prompt', { agent: 'plan' })).text, 'parent done');
  const request = child.requests[0]!;
  assert.deepEqual(request.messages.map(m => m.content), ['Worker instructions', 'Child prompt']);
  assert.deepEqual(request.tools?.map(tool => tool.name), ['read', 'list', 'glob', 'grep', 'todo', 'webfetch']);
  const progress = events.filter(e => e.type === 'tool.progress');
  assert.deepEqual(progress.map(e => e.text), ['worker: read', 'worker: task', 'worker: write']);
  assert.ok(progress.every(e => e.subagent?.agent === 'worker' && e.subagent.id === progress[0]?.subagent?.id));
  const transcript = new Transcript();
  for (const event of events) transcript.apply(event);
  const card = transcript.items.find(item => item.kind === 'tool');
  assert.deepEqual(card?.kind === 'tool' && card.progress, progress.map(e => e.text));
  assert.doesNotMatch(JSON.stringify(parent.requests[1]?.messages), /child tool output|Worker instructions/);
  assert.match(JSON.stringify(parent.requests[1]?.messages), /child done/);
  const feedback = JSON.stringify(child.requests.at(-1)?.messages);
  for (const name of ['task', 'write']) assert.ok(feedback.includes(`tool '${name}' is not permitted`));
  assert.deepEqual(events.filter(e => e.type === 'message.end').map(e => e.text), ['parent done']);
});

test('delegation inherits approvals and config denies', async t => {
  const parent = scriptedModel({ turns: [delegate(), 'parent done', 'Checks pending'] });
  const child = scriptedModel({ turns: [read, write, 'result'] });
  const seen: string[] = [];
  const { session, cwd, events } = await setup(t, parent, child, {
    configRules: [{ tool: 'read', action: 'deny' }],
    async approve(req) { seen.push(req.callId); return 'allow-once'; },
  });
  await session.turn('go');
  assert.deepEqual(seen, [`${events.find(e => e.subagent)?.subagent?.id}:call`]);
  assert.match(JSON.stringify(child.requests[1]?.messages), /config rule sets deny/);
  assert.equal(readFileSync(join(cwd, 'new.txt'), 'utf8'), 'written');
  assert.equal(events.find(e => e.type === 'file.changed')?.subagent?.agent, 'worker');
});

for (const parentChecks of [false, true]) test(`delegated checks record their provenance, parent checks=${parentChecks}`, async t => {
  const command = 'node --test created.test.cjs';
  const parent = scriptedModel({ turns: [delegate(), 'parent done',
    ...(parentChecks ? [call('bash', { command }), 'Checked'] : ['Checks pending'])] });
  const child = scriptedModel({ turns: [write, call('bash', { command }), 'child done'] });
  const { session, cwd, events } = await setup(t, parent, child, { mode: 'auto' });
  writeFileSync(join(cwd, 'created.test.cjs'), [
    "const { test } = require('node:test');",
    "const assert = require('node:assert/strict');",
    "test('created file', () => assert.equal(require('node:fs').readFileSync('new.txt', 'utf8'), 'written'));",
  ].join('\n'));
  const result = await session.turn('Create and check a file');
  assert.equal(result.verification, parentChecks ? 'verified' : 'unverified');
  assert.equal(parent.requests.length, parentChecks ? 4 : 3);
  assert.equal(child.requests.length, 3);
  const record = events.find(e => e.type === 'verify.record');
  assert.equal(record?.subagent?.agent, 'worker');
  assert.equal(record?.candidateHash, result.candidateHash);
  assert.equal(record?.command, command);
  assert.equal(record?.exitCode, 0);
  assert.match(String(parent.requests[2]?.messages.at(-1)?.content), /Verification for the current candidate/);
  const parentRecords = events.filter(e => e.type === 'verify.record').filter(e => !e.subagent);
  assert.equal(parentRecords.length, Number(parentChecks));
  if (parentChecks) assert.equal(parentRecords[0]?.candidateHash, result.candidateHash);
});

test('caps final text in UTF-8 and rejects primary-only targets', async t => {
  const parent = scriptedModel({ turns: [delegate('review'), delegate(), 'done'] });
  const large = '€'.repeat(10_000);
  const child = scriptedModel({ turns: [large] });
  const { session, events } = await setup(t, parent, child);
  await session.turn('go');
  assert.match(events.find(e => e.type === 'tool.result')?.output ?? '', /Unknown subagent/);
  const feedback = parent.requests.at(-1)?.messages.filter(m => m.role === 'tool').at(-1)?.content;
  assert.equal(typeof feedback === 'string' ? feedback.match(/€/g)?.length : undefined, Math.trunc(20_480 / 3));
  assert.doesNotMatch(String(feedback), /�/);
});

test('four children may run concurrently, the fifth is refused, and abort frees capacity', { timeout: 5000 }, async t => {
  const four = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let active = 0;
  const child = functionModel({ async respond() {
    if (++active === 4) four.resolve();
    await release.promise;
    return 'child done';
  } });
  const parent = functionModel({ respond: request => request.messages.at(-1)?.role === 'tool' ? 'done' : delegate() });
  const { session, events } = await setup(t, parent, child);
  const controller = new AbortController();
  const running = Array.from({ length: 4 }, () => session.turn('start', { signal: controller.signal }));
  try {
    await four.promise;
    assert.equal((await session.turn('overflow')).text, 'done');
    assert.ok(events.some(e => e.type === 'tool.result' && e.output.includes('4 concurrent')));
    controller.abort();
    assert.deepEqual((await Promise.all(running)).map(turn => turn.reason), Array.from({ length: 4 }, () => 'cancelled'));
  } finally {
    release.resolve();
  }
  assert.equal((await session.turn('after abort')).text, 'done');
  assert.equal(child.calls, 5);
});

test('the TUI cycles and completes primary custom agents', async t => {
  const model = scriptedModel({ turns: ['done'] });
  const { agents } = await setup(t, model, model);
  const submitted = Promise.withResolvers<unknown>();
  const view = new SessionView({ agents, runTurn: (_prompt, _files, options) => submitted.resolve(options) });
  const ctx = { requestRender() {} } as AppContext;
  view.action('agent.cycle', ctx);
  assert.equal(view.agent, 'plan');
  view.action('agent.cycle', ctx);
  assert.equal(view.agent, 'review');
  view.editor.text = '@@rev';
  view.action('agent.cycle', ctx);
  assert.equal(view.editor.text, '@@review ');
  view.editor.text += 'inspect';
  view.action('input.submit', ctx);
  assert.deepEqual(await submitted.promise, { agent: 'review' });
});

test('the TUI launches a flagged custom agent and renders tagged delegation progress', async t => {
  const { cwd, write } = fixture(t);
  write('note.txt', 'content');
  write('parent.json', JSON.stringify([delegate(), 'Parent final answer']));
  write('child.json', JSON.stringify([read, 'Child final answer']));
  const config: FlakeConfig = {
    model: 'scripted/offline',
    providers: {
      parent: { type: 'scripted', script: join(cwd, 'parent.json') },
      child: { type: 'scripted', script: join(cwd, 'child.json') },
    },
    agent: {
      review: { mode: 'primary', model: 'parent/test', tools: ['read', 'task'] },
      worker: { mode: 'subagent', model: 'child/test', tools: ['read'] },
    },
  };
  const ready = Promise.withResolvers<ReturnType<typeof TuiApp.headless>>();
  const store = new SessionStore(join(cwd, 'data'));
  const run = startTui({ cwd, config, flags: { agent: 'review' }, store, createApp(view) {
    const app = TuiApp.headless(140, 24, view);
    const start = app.start.bind(app);
    app.start = () => { ready.resolve(app); return start(); };
    return app;
  } });
  const app = await Promise.race([ready.promise, run.then(() => { throw new Error('TUI exited before opening'); })]);
  try {
    app.input('Inspect\r');
    await t.waitFor(() => {
      app.advance();
      const screen = app.terminal.toLines().join('\n');
      assert.match(screen, /Parent final answer/);
      assert.match(screen, /worker: read/);
      assert.match(screen, /parent\/test/);
    }, { timeout: 30_000 });
  } finally {
    app.input('/exit\r');
    assert.equal(await run, 0);
  }
  const [session] = await store.list({ cwd });
  assert.equal(session?.agent, 'review');
});

test('task cannot inherit a parent read or refresh its stale hash', async t => {
  const overwrite = call('write', { path: 'note.txt', content: 'child change' });
  const parent = scriptedModel({ turns: [read, delegate(), overwrite, 'done', 'Checks pending'] });
  const child = scriptedModel({ turns: [overwrite, read, overwrite, 'done'] });
  const { session, events } = await setup(t, parent, child, { mode: 'auto' });
  await session.turn('start');
  const results = events.flatMap(event => event.type === 'tool.result' ? [event.output] : []);
  assert.match(JSON.stringify(child.requests[1]?.messages), /Read the file before overwriting it/);
  assert.match(results.at(-1)!, /Stale file, re-read note.txt/);
});


test('delegated edits count toward the parent lean scope only', async t => {
  const parent = scriptedModel({ turns: [delegate(), 'done', 'justified', 'justified'] });
  const child = scriptedModel({ turns: [write, 'written'] });
  const { session, events } = await setup(t, parent, child, { lean: { maxNewFiles: 0 }, approve: async () => 'allow-once' });
  assert.equal((await session.turn('go')).text, 'justified\n\nVerification: unverified.');
  assert.equal(child.requests.length, 2);
  assert.equal(parent.requests.length, 4);
  const warnings = events.filter(event => event.type === 'scope.warning');
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0]?.subagent, undefined);
  assert.deepEqual(events.filter(e => e.type === 'scope.warning' || e.type === 'verify.status').map(e => e.type), ['scope.warning', 'verify.status']);
});

for (const verdict of ['clear', 'blocking'] as const) {
  test(`end-of-turn reviewer is isolated and bounded (${verdict})`, async t => {
    // Reviewer uses the parent's model in an independent conversation.
    const correction = verdict === 'blocking' ? [
      call('write', { path: 'correction.txt', content: 'fixed' }), 'corrected',
    ] : [];
    const model = scriptedModel({ turns: [write, 'done', call('write', { path: 'forbidden.txt', content: 'bad' }),
      JSON.stringify({ verdict, findings: 'Check new.txt behavior' }), ...correction, 'No verification run'] });
    const { session, events, cwd } = await setup(t, model, model, {
      review: { enabled: true }, configRules: [{ tool: '*', action: 'allow' }],
    });
    await session.turn('Create a note');
    const reviews = events.filter(e => e.type === 'review.verdict');
    assert.equal(reviews.length, 1);
    assert.equal(reviews[0]?.verdict, verdict);
    assert.deepEqual(model.requests[2]?.tools?.map(tool => tool.name), ['read', 'glob', 'grep']);
    assert.match(JSON.stringify(model.requests[2]?.messages), /Create a note.*new.txt/);
    assert.match(JSON.stringify(model.requests.at(-1)?.messages), /Verification for the current candidate/);
    assert.throws(() => readFileSync(join(cwd, 'forbidden.txt')));
    assert.equal(model.requests.length, verdict === 'blocking' ? 7 : 5);
    if (verdict === 'blocking') {
      assert.match(JSON.stringify(model.requests[4]?.messages), /Advisory reviewer findings/);
      assert.match(JSON.stringify(model.requests.at(-1)?.messages), /correction.txt/);
      assert.equal(readFileSync(join(cwd, 'correction.txt'), 'utf8'), 'fixed');
    }
  });
}

test('review skips unchanged turns and defaults off', async t => {
  const model = scriptedModel({ turns: ['unchanged', write, 'done'] });
  const { session, events } = await setup(t, model, model, { review: { enabled: true }, configRules: [{ tool: '*', action: 'allow' }] });
  await session.turn('inspect');
  session.setReview(false);
  await session.turn('write');
  assert.equal(events.filter(e => e.type === 'review.verdict').length, 0);
});

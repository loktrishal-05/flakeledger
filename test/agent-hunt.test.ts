import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { scriptedModel } from '@future-agi/omega-core/testing';
import { EventBus } from '../src/agent/event-bus.ts';
import { evaluate } from '../src/agent/permissions.ts';
import { AgentSession } from '../src/agent/session.ts';
import { allTools, ToolRegistry } from '../src/agent/tools/registry.ts';
import { verifyChange, type VerifyEmit } from '../src/agent/verify.ts';
import { git } from '../src/fixer.ts';
import { SessionStore } from '../src/session/store.ts';

const file = 'seeded.test.js';
const odd = "seed % 2 === 1";
const cases = [
  { file, condition: odd, verdict: 'intermittent', failingSeeds: [1, 3] },
  { file: 'stable.test.js', condition: 'false', verdict: 'not_reproduced', failingSeeds: [] },
  { file: 'broken.test.js', condition: 'true', verdict: 'consistently_failing', failingSeeds: [1, 2, 3, 4] },
];

function project(t: TestContext) {
  const cwd = mkdtempSync(join(tmpdir(), 'agent-hunt-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const controller = new AbortController();
  const ctx = { cwd, signal: controller.signal, sessionId: 'test', readFiles: new Map<string, string>() };
  const registry = new ToolRegistry();
  for (const tool of allTools()) registry.register(tool);
  const write = (path: string, condition: string, body = '') => writeFileSync(join(cwd, path), `
    const test = require('node:test');
    const seed = Number(process.env.FLAKE_SEED);
    test('seeded case', async () => {
      ${body}
      if (${condition}) throw new Error('failed at seed ' + seed + ' ' + 'x'.repeat(400));
    });
  `);
  for (const entry of cases) write(entry.file, entry.condition);
  return { cwd, ctx, registry, controller, write };
}

async function stage(cwd: string) {
  await git(cwd, 'init', '-q');
  await git(cwd, '-c', 'core.autocrlf=false', 'add', '--', file);
}

test('hunt classifies file outcomes, bounds failure messages and reports each seed', async t => {
  const { ctx, registry } = project(t);
  for (const entry of cases) {
    const lines: string[] = [];
    const result = await registry.run('hunt', { file: entry.file, seeds: 4 }, { ...ctx, progress: line => lines.push(line) });
    assert.ok(result.ok, result.output);
    const [row] = result.meta?.results as [{ firstFailure: string; failingSeeds: number[]; verdict: string; failRate: number }];
    assert.deepEqual(row.failingSeeds, entry.failingSeeds);
    assert.equal(row.verdict, entry.verdict);
    assert.equal(row.failRate, entry.failingSeeds.length / 4);
    assert.equal(row.firstFailure.length, entry.failingSeeds.length ? 300 : 0);
    assert.equal(lines.length, 4);
    for (let seed = 1; seed <= 4; seed++) {
      assert.ok(lines.includes(`seed ${seed}/4 ${entry.failingSeeds.includes(seed) ? 'fail' : 'pass'}`));
    }
    assert.equal(result.output.includes('flaky: reproduce with replay seeds [1,3]; prove a fix with /verify'),
      entry.verdict === 'intermittent');
  }
});

test('hunt abort prevents another batch and concurrent replay is capped at four', async t => {
  const { cwd, ctx, registry, controller, write } = project(t);
  const progress: string[] = [];
  const aborted = await registry.run('hunt', { file, seeds: 12 }, {
    ...ctx, progress: line => { progress.push(line); controller.abort(); },
  });
  assert.equal(aborted.ok, false);
  assert.match(aborted.output, /abort/i);
  assert.equal(progress.length, 4);
  assert.ok(progress.every(line => /^seed [1-4]\/12 /.test(line)));

  write(file, 'false', `
    const { appendFileSync } = require('node:fs');
    appendFileSync('activity', '+\\n');
    await new Promise(resolve => setTimeout(resolve, 200));
    appendFileSync('activity', '-\\n');
  `);
  const run = await registry.run('replay', { file, seeds: [1, 2, 3, 4, 5, 6] },
    { ...ctx, signal: new AbortController().signal });
  assert.ok(run.ok, run.output);
  let active = 0;
  let peak = 0;
  const activity = readFileSync(join(cwd, 'activity'), 'utf8').trim().split('\n');
  assert.equal(activity.length, 12);
  for (const mark of activity) {
    active += mark === '+' ? 1 : -1;
    peak = Math.max(peak, active);
  }
  assert.equal(active, 0);
  assert.ok(peak > 1 && peak <= 4, `peak concurrency: ${peak}`);
});

test('replay keeps exact seeds including zero and repeats', async t => {
  const { ctx, registry } = project(t);
  const result = await registry.run('replay', { file, seeds: [7, 0, 7] }, ctx);
  assert.ok(result.ok, result.output);
  assert.deepEqual(result.output.split('\n').map(line => line.split(':')[0]), ['seed 7 fail', 'seed 0 pass', 'seed 7 fail']);
  assert.match(result.output, /failed at seed 7/);
});

test('tools reject invalid inputs and reuse the execute permission defaults', async t => {
  const { ctx, registry } = project(t);
  for (const [name, input] of [
    ['hunt', { file: '../seeded.test.js' }], ['hunt', { file, seeds: 101 }],
    ['replay', { file, seeds: [] }], ['replay', { file, seeds: [1.5] }], ['ledger', { action: 'delete' }],
  ] as const) {
    const rejected = await registry.run(name, input, ctx);
    assert.equal(rejected.ok, false);
    assert.match(rejected.output, /invalid/i);
  }
  for (const kind of ['hunt', 'replay', 'verify']) {
    assert.equal(evaluate({ tool: kind, kind: 'execute', target: file, mode: 'build' }).action, 'ask');
    assert.equal(evaluate({ tool: kind, kind: 'execute', target: file, mode: 'auto' }).action, 'allow');
  }
});

test('ledger reads a bounded event list and reports missing context', async t => {
  const { ctx, registry } = project(t);
  const ledger = {
    async verify() { return { ok: false, events: 7 }; },
    async recent(n: number) { assert.equal(n, 2); return ['turn.start', 'verify.end']; },
  };
  assert.equal((await registry.run('ledger', { action: 'status' }, ctx)).output, 'no session ledger');
  assert.equal((await registry.run('ledger', { action: 'status' }, { ...ctx, ledger })).output, 'events: 7, ok: false');
  assert.equal((await registry.run('ledger', { action: 'recent', limit: 2 }, { ...ctx, ledger })).output, 'turn.start\nverify.end');
});

test('verification replays observed failures, runs fresh seeds and binds the diff in a stable receipt', async t => {
  const { cwd, write } = project(t);
  await stage(cwd);
  const options = { cwd, file, failingSeeds: [1, 3], passingSeeds: [2, 4], fresh: 2 };
  const unfixed = await verifyChange(options);
  assert.equal(unfixed.verdict, 'fail');
  assert.ok(unfixed.failures.every(row => row.exitCode === 1));
  assert.deepEqual(unfixed.failures.map(row => row.seed), [1, 3, 5]);

  write(file, 'false');
  const events: Parameters<VerifyEmit>[] = [];
  const fixed = await verifyChange({ ...options, emit: (...event) => events.push(event) });
  assert.equal(fixed.verdict, 'pass');
  assert.equal(fixed.runs, 4);
  assert.equal(fixed.missProbability, 0.25);
  assert.match(fixed.receiptId ?? '', /^[0-9a-f]{16}$/);
  assert.deepEqual(events.map(([type, payload]) => [type, payload.done, payload.total]), [
    ['verify.start', 0, 4],
    ...[1, 2, 3, 4].map(done => ['verify.progress', done, 4]),
    ['verify.end', 4, 4],
  ]);
  assert.equal(events.at(-1)?.[1].receiptId, fixed.receiptId);
  assert.equal((await verifyChange(options)).receiptId, fixed.receiptId);
  write(file, 'false', '// changed diff');
  assert.notEqual((await verifyChange(options)).receiptId, fixed.receiptId);

  writeFileSync(join(cwd, file), "require('node:test').skip('ignored', () => {});\n");
  assert.equal((await verifyChange({ ...options, fresh: 0 })).verdict, 'error');
  const signal = AbortSignal.abort();
  assert.equal((await verifyChange({ ...options, signal })).verdict, 'error');
  await assert.rejects(verifyChange({ ...options, failingSeeds: [2] }), /distinct/);
});

test('agent ledger tools read the connected session store', async t => {
  const { cwd, registry } = project(t);
  const store = new SessionStore(join(cwd, 'data'));
  const { id: sessionId } = await store.create({ cwd, model: 'mock/test', agent: 'build', mode: 'auto' });
  const bus = new EventBus();
  const outputs: string[] = [];
  bus.on(event => { if (event.type === 'tool.result') outputs.push(event.output); });
  const model = scriptedModel({ turns: [
    { toolCalls: ['status', 'recent'].map(action => ({ id: action, name: 'ledger', arguments: { action } })) },
    'Done',
  ] });
  const session = new AgentSession({ sessionId, cwd, registry, bus, model, store,
    modelRef: 'mock/test', mode: 'auto', configRules: [], interactive: false, systemPrompt: '' });
  assert.equal((await session.turn('Inspect the ledger')).reason, 'done');
  assert.ok(outputs.includes('events: 1, ok: true'));
  assert.ok(outputs.includes('#1 turn 0 session.start'));
});

test('/verify goes through approvals and emits proof without calling a model', async t => {
  const { cwd, write, registry } = project(t);
  await stage(cwd);
  write(file, 'false');
  const bus = new EventBus();
  const model = scriptedModel({ turns: ['Unexpected model call'] });
  const store = new SessionStore(join(cwd, 'data'));
  const { id: sessionId } = await store.create({ cwd, model: 'mock/test', agent: 'build', mode: 'build' });
  const emitted: string[] = [];
  bus.on(event => emitted.push(event.type));
  const session = new AgentSession({ sessionId, cwd, registry, bus, model, store,
    modelRef: 'mock/test', mode: 'build', configRules: [], interactive: true, systemPrompt: '',
    approve: async request => { assert.equal(request.tool, 'verify'); return 'allow-once'; } });
  const command = `/verify ${JSON.stringify({ file, failingSeeds: [1], fresh: 1 })}`;
  assert.match((await session.turn(command)).text, /verify pass .*2 runs.*receipt/);
  assert.deepEqual(emitted.filter(type => type.startsWith('verify.')),
    ['verify.start', 'verify.progress', 'verify.progress', 'verify.end']);
  assert.equal(model.requests.length, 0);
});

test('/verify rejects malformed commands and fails closed without approval', async t => {
  const { cwd, registry } = project(t);
  const bus = new EventBus();
  const model = scriptedModel({ turns: ['Unexpected model call'] });
  const sessionId = 'test';
  const denied = new AgentSession({ sessionId, cwd, registry, bus, model, modelRef: 'mock/test',
    mode: 'build', configRules: [], interactive: false, systemPrompt: '' });
  const command = `/verify ${JSON.stringify({ file, failingSeeds: [1] })}`;
  assert.equal((await denied.turn(command)).reason, 'approval-denied');
  assert.equal((await denied.turn('/verify')).reason, 'error');
  assert.equal(model.requests.length, 0);
});

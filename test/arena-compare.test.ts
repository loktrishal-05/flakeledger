import assert from 'node:assert/strict';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { arms, compare, interval, load, runs, sampleRepo, schedule, sleepWatch, summarize } from '../scripts/arena-compare.ts';
import { agents, prepare } from '../scripts/arena-agents.ts';
import { targets } from '../scripts/arena-protocol.ts';
import { product } from '../scripts/arena.ts';
import { loadLines, verifyChain } from '../src/ledger.ts';
import { loadManifest } from '../src/manifest.ts';
import type { runFile } from '../src/runner.ts';

function temp(t: { after(fn: () => void): void }) {
  const dir = mkdtempSync(join(tmpdir(), 'compare-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  return dir;
}

test('the schedule covers every cell once and spreads each version over all positions', () => {
  const cells = schedule();
  assert.equal(cells.length, agents.length * targets.length * arms.length * runs);
  assert.equal(new Set(cells.map(c => JSON.stringify(c))).size, cells.length);
  const first = cells.filter((_, i) => i % 3 === 0).map(c => c.arm);
  for (const arm of arms) assert.equal(first.filter(a => a === arm).length, cells.length / 9, arm);
  for (let i = 0; i < cells.length; i += 3) {
    assert.equal(new Set(cells.slice(i, i + 3).map(c => JSON.stringify([c.agent, c.testId, c.run]))).size, 1);
  }
});

test('a sample lives in its own repository, where a correct fix passes that repository\'s own tests', t => {
  const work = temp(t);
  const { testId } = targets.find(e => e.class === 'random')!;
  const before = readFileSync('fixture/flaky/random.test.ts', 'utf8');
  const { dir, baseCommit } = sampleRepo(work, testId);
  assert.equal(sampleRepo(work, testId).baseCommit, baseCommit);
  assert.match(baseCommit, /^[a-f0-9]{40}$/);
  assert.ok(!existsSync(join(dir, 'AGENTS.md')) && !existsSync(join(dir, 'test')));
  const file = join(dir, 'fixture/flaky/random.test.ts');
  assert.equal(readFileSync(file, 'utf8').replaceAll('\r\n', '\n'), before.replaceAll('\r\n', '\n'));
  writeFileSync(file, before.replace("deepEqual(titles, ['Blue sky', 'Blue sea'])", "deepEqual(titles.sort(), ['Blue sea', 'Blue sky'])"));
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  for (const seed of ['1', '4']) execFileSync(process.execPath, ['--test', 'fixture/flaky/random.test.ts'], { cwd: dir, env: { ...env, FLAKE_SEED: seed } });
  assert.equal(readFileSync('fixture/flaky/random.test.ts', 'utf8'), before);
});

test('both versions run on the same evidence, a limit, a setup failure or lost internet starts a cell again, and a resume repeats nothing', async t => {
  const root = temp(t), out = join(root, 'out'), work = join(root, 'work');
  t.mock.method(console, 'log', () => {});
  const fake: typeof prepare = (agent, cwd, _, version, observe) => prepare(agent, cwd, `node ${resolve('test/fakes/arena-agent.ts')}`, version, observe);
  const runner: typeof runFile = async ({ file, seed, worktree }) => {
    const repaired = readFileSync(join(worktree!, file.replace('.test.ts', '.ts')), 'utf8').includes('// repaired');
    return loadManifest().filter(e => e.testId.startsWith(file + '#')).map(({ testId, expectedVerdict }, order) => ({
      testId, seed, order, outcome: !repaired && seed === 4 && expectedVerdict === 'intermittent' ? 'fail' : 'pass',
      outputTail: 'seeded failure', startedAt: '', endedAt: '', durationMs: 1 }));
  };
  let calls = 0, waits = 0, probes = 0, server: ChildProcess | undefined, serverExit: Promise<unknown> | undefined;
  const configure: typeof prepare = async (agent, cwd) => ({ ...await fake(agent, cwd), async invoke(prompt, _file, tree) {
    const preflighted = !prompt.includes('<untrusted-data>');
    if (preflighted) appendFileSync(join(tree, 'note.txt'), 'b\n');
    else calls++;
    const reply = { outcome: 'completed', finalText: 'Fixed', sessionId: 's', effectiveModel: 'fake', diagnostic: '', inputTokens: 1, outputTokens: 1,
      costUsd: null, subscription_covered: null, exitCode: 0, subagentSessionId: 's', workerMs: 1000, processStatus: 'done', timedOut: false, cancelled: false } as never as Awaited<ReturnType<Awaited<ReturnType<typeof prepare>>['invoke']>>;
    if (preflighted) return reply;
    if (calls === 1) {
      // An agent's background server outlives the cell and, on Windows, keeps its folder from being deleted.
      server = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 120000)'], { cwd: tree, stdio: 'ignore' });
      // Listen from the start: on a slow machine it ends by itself before the comparison does.
      serverExit = once(server, 'exit');
    }
    if (calls === 2) throw new Error('The agent never started');
    if (calls === 1) return { ...reply, exitCode: 1, outcome: 'error', finalText: '', diagnostic: 'You have hit your usage limit' };
    const data = JSON.parse(prompt.split('<untrusted-data>\n')[1]!.split('\n</untrusted-data>')[0]!);
    if (data.hypothesis === 'order') return { ...reply, finalText: 'I made no edits.' };
    appendFileSync(join(tree, data.allowedFiles[1]), '\n// repaired\n');
    return reply;
  } });
  const options = { v1: process.cwd(), work, out, selected: ['tirion' as const], configure, runner, repetitions: 1, wait: async () => { waits++; }, internet: async () => ++probes !== 20 };
  try { await compare(options); } finally {
    server?.kill();
    await serverExit;
  }
  const { records } = loadLines(join(out, 'results.jsonl'));
  assert.ok(verifyChain(records).ok);
  const ends = records.filter(r => r.action === 'cell_finished');
  assert.equal(ends.filter(r => r.verdict === 'HARNESS_ERROR').length, 1);
  // The connection was down after one run. That run is void whatever its result, and its cell ran again.
  const lost = records.filter(r => r.action === 'cell_void');
  assert.equal(lost.length, 1);
  const same = ends.filter(r => ['agent', 'arm', 'testId', 'run'].every(key => r[key] === lost[0]![key]) && r.verdict !== 'HARNESS_ERROR');
  assert.deepEqual(same.map(r => r.verifiedFixed), [same[0]!.verifiedFixed, same[0]!.verifiedFixed]);
  const cells = ends.filter(r => r.verdict !== 'HARNESS_ERROR' && r !== same[0]);
  assert.equal(cells.length, 12);
  assert.equal(waits, 1);
  assert.equal(records.filter(r => r.action === 'cell_paused').length, 1);
  assert.equal(records.filter(r => r.action === 'sample').length, 200);
  assert.ok(cells.filter(r => !String(r.testId).includes('order.test')).every(r => r.verifiedFixed));
  for (const r of cells.filter(r => String(r.testId).includes('order.test'))) assert.deepEqual([r.verdict, r.claimedFixed], ['NO_CHANGE', 'not_claimed'], JSON.stringify(r));
  const summary = readFileSync(join(out, 'summary.md'), 'utf8');
  assert.match(summary, /\| Verified \| 3\/4 \| 3\/4 \| 3\/4 \|/);
  assert.match(summary, /False "fixed" claims \| 0 \| 0 \| 0/);
  assert.match(summary, /Cells finished: 12 of 12\./);
  assert.match(summary, /setup failed: 1\./);
  assert.match(summary, /internet was down or the laptop slept: 1\./);
  assert.match(summary, /if runs without internet or cut by sleep count \| 3\/4 \| 3\/4 \| 3\/4 \|/);
  // Lose the last result: only that cell runs again.
  const lines = readFileSync(join(out, 'results.jsonl'), 'utf8').trimEnd().split('\n');
  writeFileSync(join(out, 'results.jsonl'), lines.slice(0, -1).join('\n') + '\n');
  const before = calls;
  await compare(options);
  assert.ok(calls - before <= 3 && calls > before);
  assert.equal(loadLines(join(out, 'results.jsonl')).records.filter(r => r.action === 'cell_interrupted').length, 1);
  assert.equal(summarize(out).match(/Verified \|.*/)?.[0], summary.match(/Verified \|.*/)?.[0]);
  await assert.rejects(compare({ ...options, configure: async (...args) => ({ ...await configure(...args), version: 'newer' }) }), /changed from/);
});

test('sleep during a run is noticed from the gap between two ticks', () => {
  let clock = 0;
  const steady = sleepWatch(() => clock);
  clock += 5000;
  assert.equal(steady(), false);
  const cut = sleepWatch(() => clock);
  clock += 3_600_000;
  assert.equal(cut(), true);
});

test('the code under test loads from a checkout, and the interval is the Wilson interval', async () => {
  assert.deepEqual(Object.keys(await load('.')).sort(), Object.keys(product).sort());
  const [low, high] = interval(9, 12);
  assert.ok(Math.abs(low - 0.468) < 0.001 && Math.abs(high - 0.911) < 0.001);
});

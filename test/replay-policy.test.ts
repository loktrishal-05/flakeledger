import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { failureInterval, runsNeeded, type ReplayPolicy } from '../src/evidence.ts';
import { loadLines } from '../src/ledger.ts';
import { runShift } from '../src/shift.ts';
import { verify } from '../src/verifier.ts';
import { verifyRun } from '../src/verify-run.ts';
import { repository } from './fakes/repository.ts';

type Outcome = 'pass' | 'fail';

function setup(t: TestContext) {
  const { repoDir, baseCommit, git } = repository(t);
  const file = 'fixture/flaky/random.test.ts';
  const module = 'fixture/flaky/random.ts';
  const path = join(repoDir, module);
  const source = readFileSync(path, 'utf8');
  writeFileSync(path, source.replace('shuffled(titles.filter(title => title.includes(query)), random)', 'titles.filter(title => title.includes(query))'));
  const diff = `${git('diff')}\n`;
  writeFileSync(path, source);
  // No module: this is how a target repository's test reaches the verifier, with unknown seeding.
  const task = { file, testId: file, hypothesis: 'unknown', baseCommit };
  return { repoDir, task, fixAttempt: { attempt: 1, diff, diffHash: createHash('sha256').update(diff).digest('hex') } };
}

// Outcomes follow the call number, not the seed: the way a real timing flake behaves.
function script(testId: string, outcome: (call: number) => Outcome) {
  let calls = 0;
  return async ({ seed }: { seed: number }) => [{ testId, seed, order: 0, outcome: outcome(++calls), outputTail: '',
    startedAt: '', endedAt: '', durationMs: 1 }];
}

const passing = Array.from({ length: 12 }, (_, i) => i + 10);

test('a flake that ignores its seed is reproduced by repetition and needs a larger replay', async t => {
  const args = setup(t);
  const seeds = { failingSeeds: [2, 5, 7], passingSeeds: passing };
  // Base: passes 5 times, then fails. Everything after that is the fixed candidate.
  const result = await verify({ ...args, seeds, runner: script(args.task.testId, call => call === 6 ? 'fail' : 'pass') });
  assert.equal(result.verdict, 'REPLAY_OK');
  const { base, replay, assurance, freshSeeds } = result.evidence;
  assert.deepEqual(base.map(row => row.repeat), [undefined, undefined, undefined, 1, 2, 3]);
  const expected = runsNeeded(failureInterval(3, 15).low);
  assert.ok(expected > 20);
  assert.equal(freshSeeds.length, expected);
  assert.equal(replay.length, 3 + expected);
  assert.equal(assurance.seeded, false);
  assert.ok(assurance.maxRemainingRate <= failureInterval(3, 15).low);
});

test('a base that never fails again stays stale after a bounded number of repeats', async t => {
  const args = setup(t);
  let calls = 0;
  const pass = script(args.task.testId, () => 'pass');
  const result = await verify({ ...args, seeds: { failingSeeds: [2, 5, 7], passingSeeds: passing },
    runner: options => { calls++; return pass(options); } });
  assert.equal(result.verdict, 'STALE');
  assert.equal(calls, 3 + runsNeeded(3 / 15));
  assert.equal(result.evidence.replay.length, 0);
});

test('one failure in the larger replay rejects a candidate that 20 runs would have accepted', async t => {
  const args = setup(t);
  const seeds = { failingSeeds: [2, 5, 7], passingSeeds: passing };
  const result = await verify({ ...args, seeds, runner: script(args.task.testId, call => call === 1 || call === 30 ? 'fail' : 'pass') });
  assert.equal(result.verdict, 'REPLAY_FAILED');
  assert.ok(result.evidence.replay.length > 23);
});

test('all-clean replay below the requested proof is insufficient, never REPLAY_OK', async t => {
  const args = setup(t);
  const policy: ReplayPolicy = { detectRate: 0.01, maxFreshRuns: 5 };
  const result = await verify({ ...args, policy, seeds: { failingSeeds: [4], passingSeeds: [1] },
    runner: script(args.task.testId, call => call === 1 ? 'fail' : 'pass') });
  assert.equal(result.verdict, 'INSUFFICIENT_EVIDENCE');
  assert.equal(result.evidence.assurance.needed, 299);
  assert.equal(result.evidence.freshSeeds.length, 5);
});

test('resume reuses base repeats instead of drawing a new sample', async t => {
  const args = setup(t);
  const seeds = { failingSeeds: [2, 5], passingSeeds: passing };
  const history: NonNullable<Parameters<typeof verify>[0]['history']> = [];
  let left = 10_000;
  const first = await verify({ ...args, seeds, remainingMs: () => left,
    runner: script(args.task.testId, call => call === 4 ? 'fail' : 'pass'),
    onSample(stage, sample) { history.push({ stage, sample }); if (history.length === 6) left = 0; } });
  assert.equal(first.verdict, 'VERIFY_INTERRUPTED');
  let reruns = 0;
  const second = await verify({ ...args, seeds, history, onSample: () => { reruns++; }, runner: script(args.task.testId, () => 'pass') });
  assert.equal(second.verdict, 'REPLAY_OK');
  assert.equal(second.evidence.base.length, 4);
  assert.equal(reruns + history.length, second.evidence.base.length + second.evidence.replay.length);
});

test('the seeded bundled fixture still treats a base mismatch as stale at once', async t => {
  const args = setup(t);
  const task = { ...args.task, module: 'fixture/flaky/random.ts' };
  let calls = 0;
  const pass = script(task.testId, () => 'pass');
  const result = await verify({ ...args, task, seeds: { failingSeeds: [2, 5], passingSeeds: passing },
    runner: options => { calls++; return pass(options); } });
  assert.deepEqual([result.verdict, calls], ['STALE', 2]);
});

test('a capped shift reports NEEDS_REVIEW without a receipt, and its evidence still audits', async t => {
  const { repoDir, task: { file } } = setup(t);
  const task = { file, testId: `${file}#search returns both matching titles` };
  const runDir = join(repoDir, 'run');
  process.env.FLAKELEDGER_TIRION = 'node test/fakes/fake-tirion.ts';
  process.env.TIRION_FAKE_EXIT = 'repair-random';
  t.after(() => { delete process.env.FLAKELEDGER_TIRION; delete process.env.TIRION_FAKE_EXIT; });
  await assert.rejects(runShift({ repoDir, runDir: `${runDir}-bad`, minutes: 1, detectRate: 2 }), /--detect-rate/);
  const report = await runShift({ repoDir, runDir, minutes: 2, maxSeed: 4, detectRate: 0.01, maxFreshRuns: 3,
    runner: async ({ file, seed }) => file === task.file ? [{ testId: task.testId, seed, order: 0,
      outcome: seed === 4 ? 'fail' as const : 'pass' as const, startedAt: new Date(0).toISOString(),
      endedAt: new Date(1).toISOString(), durationMs: 1, outputTail: 'fixture' }] : [] });
  assert.match(report, /INSUFFICIENT_EVIDENCE; final: NEEDS_REVIEW\n {2}- Needed 299 fresh runs, but the limit allowed 3/);
  assert.equal(loadLines(join(runDir, 'receipts.jsonl')).records.length, 0);
  const audit = verifyRun(runDir);
  assert.ok(audit.ok, audit.summary);
});

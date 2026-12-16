import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { resolveExecutable } from '../src/exec-path.ts';
import { appendLine, loadLines, verifyChain } from '../src/ledger.ts';
import { publish } from '../src/publisher.ts';
import { buildReceipt } from '../src/receipt.ts';
import { verify } from '../src/verifier.ts';
import { runShift } from '../src/shift.ts';
import { repository } from './fakes/repository.ts';

function setup(t: TestContext, mode = 'fix') {
  const { repoDir, baseCommit, git } = repository(t);
  const file = 'fixture/flaky/random.test.ts';
  const module = 'fixture/flaky/random.ts';
  const task = { file, module, testId: `${file}#search returns both matching titles`, hypothesis: 'random', baseCommit };
  const path = join(repoDir, mode === 'skip' ? file : module);
  const source = readFileSync(path, 'utf8');
  const fixed = source.replace('shuffled(titles.filter(title => title.includes(query)), random)', 'titles.filter(title => title.includes(query))');
  writeFileSync(path, mode === 'skip' ? source.replace('test(', 'test.skip(') : mode === 'fix' ? fixed : `${source}// unchanged\n`);
  const diff = `${git('diff')}\n`;
  writeFileSync(path, source);
  const fixAttempt = { attempt: 1, diff, diffHash: createHash('sha256').update(diff).digest('hex') };
  const seeds = { failingSeeds: [4], passingSeeds: [1], freshCount: 2 };
  return { repoDir, task, fixAttempt, seeds };
}

test('guard rejects skip before executing a seed', async t => {
  const result = await verify({ ...setup(t, 'skip'), runner: async () => assert.fail('unexpected execution') });
  assert.equal(result.verdict, 'REJECTED_BY_GUARD');
  assert.ok(result.change.guards.rulesHit.includes('skip'));
});

test('stale seed, moved base, runner error and failed replay cannot publish', async t => {
  const args = setup(t, 'comment');
  const failed = await verify(args);
  assert.equal(failed.verdict, 'REPLAY_FAILED');
  assert.equal(failed.evidence.replay[0]?.outcome, 'fail');
  assert.ok(failed.evidence.replay[0]?.outputTail);
  assert.equal((await verify({ ...args, seeds: { ...args.seeds, failingSeeds: [2] } })).verdict, 'STALE');
  assert.equal((await verify({ ...args, task: { ...args.task, baseCommit: '0'.repeat(40) } })).verdict, 'STALE');
  assert.equal((await verify({ ...args, runner: async ({ seed }) => [{ seed, testId: args.task.testId, outcome: 'error',
    outputTail: 'timeout', order: null, durationMs: 1, startedAt: '', endedAt: '' }] })).verdict, 'ERROR');
});

test('Omega verifies PATCHED once, runs 20 fresh seeds and resumes without repeating work', async t => {
  const { repoDir, task } = setup(t);
  const runDir = join(repoDir, 'run');
  process.env.FLAKELEDGER_TIRION = 'node test/fakes/fake-tirion.ts';
  process.env.TIRION_FAKE_EXIT = 'repair-random';
  t.after(() => {
    delete process.env.FLAKELEDGER_TIRION;
    delete process.env.TIRION_FAKE_EXIT;
  });
  const options = { repoDir, runDir, minutes: 2, maxSeed: 4,
    runner: async ({ file, seed }: { file: string; seed: number }) => file === task.file ? [{ testId: task.testId,
      seed, order: 0, outcome: seed === 4 ? 'fail' as const : 'pass' as const, startedAt: '', endedAt: '',
      durationMs: 1, outputTail: 'fixture' }] : [] };
  await runShift(options);
  await runShift({ ...options, resume: true });
  const rows = ledger(runDir, 'events');
  assert.deepEqual(rows.filter(e => e.action === 'verification_finished').map(e => e.state), ['REPLAY_OK']);
  assert.equal(rows.filter(e => e.action === 'verification_sample').length, 22);
  assert.equal(rows.filter(e => e.action === 'publication_finished').length, 1);
  assert.equal(ledger(runDir, 'receipts').length, 1);
  assert.equal(existsSync(join(runDir, 'effects.jsonl')), false);
});

async function prepare(t: TestContext) {
  const options = setup(t);
  const { repoDir: runDir, task, fixAttempt } = options;
  const result = await verify(options);
  assert.equal(result.verdict, 'REPLAY_OK');
  assert.deepEqual(result.evidence.replay.map(row => row.seed), [4, 5, 6]);
  const fix = appendLine(join(runDir, 'events.jsonl'), { diffHash: fixAttempt.diffHash, attempt: 1, exitCode: 0 });
  const receipt = buildReceipt('run', task, fix, result);
  writeFileSync(join(runDir, 'input.json'), JSON.stringify(receipt));
  return { runDir, receipt };
}

function ledger(dir: string, name: string) {
  const rows = loadLines(join(dir, `${name}.jsonl`)).records;
  assert.deepEqual(verifyChain(rows), { ok: true });
  return rows;
}

test('default is local only: chained receipt, honest uncertainty and one-line revert', async t => {
  const { runDir, receipt } = await prepare(t);
  await publish({ runDir, repoDir: runDir, receipt });
  assert.equal(existsSync(join(runDir, 'effects.jsonl')), false);
  const path = join(runDir, 'receipts', receipt.taskId);
  const row = JSON.parse(readFileSync(`${path}.json`, 'utf8'));
  assert.deepEqual(ledger(runDir, 'receipts'), [row]);
  assert.equal(row.replay.missProbability, 0.25);
  assert.ok(row.notVerified.length);
  assert.equal(row.sonar.gate, null);
  const markdown = readFileSync(`${path}.md`, 'utf8');
  assert.match(markdown, /AI-authored by Tirion/);
  assert.match(markdown, /UNVERIFIED: awaiting SonarQube/);
  assert.ok(markdown.includes(`git revert ${row.change.candidateSha}`));
});

for (const scenario of ['once', 'push-intent', 'pr-intent', 'lost response']) {
  test(`draft publication: ${scenario}, resume never duplicates an effect`, async t => {
    const { runDir } = await prepare(t);
    const run = (...args: string[]) => spawnSync(resolveExecutable(process.execPath), ['test/fakes/publish.ts', runDir, ...args],
      { encoding: 'utf8', timeout: 30_000 });
    if (scenario !== 'once') {
      const lost = scenario === 'lost response';
      if (lost) writeFileSync(join(runDir, 'lose-response'), '');
      const crash = lost ? run() : run(scenario);
      assert.equal(crash.error, undefined);
      assert.notEqual(crash.status, 0);
      if (!lost && process.platform !== 'win32') assert.equal(crash.signal, 'SIGKILL');
      assert.equal(ledger(runDir, 'effects').at(-1)?.phase, 'INTENT');
      assert.equal(existsSync(join(runDir, 'pr.json')), lost);
    }
    for (let i = 0; i < 2; i++) {
      const result = run();
      assert.equal(result.status, 0, result.stderr);
    }
    const calls: string[][] = JSON.parse(readFileSync(join(runDir, 'calls.json'), 'utf8'));
    assert.equal(calls.filter(args => args[1] === 'create').length, 1);
    assert.equal(readFileSync(join(runDir, 'pushes'), 'utf8'), 'push\n');
    assert.equal(ledger(runDir, 'receipts').length, 1);
    const rows = ledger(runDir, 'effects');
    if (scenario === 'once') assert.deepEqual(rows.map(row => row.phase), ['INTENT', 'DONE', 'INTENT', 'DONE']);
    else assert.ok(rows.some(row => row.phase === 'RECONCILED' && row.kind === (scenario === 'push-intent' ? 'push' : 'pr')));
    if (scenario === 'lost response') assert.deepEqual(calls.map(args => args[1]), ['create', 'list']);
  });
}

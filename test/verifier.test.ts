import assert from 'node:assert/strict';
import { verifyRun } from '../src/verify-run.ts';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { resolveExecutable } from '../src/exec-path.ts';
import { appendLine, effectKey, loadLines, verifyChain } from '../src/ledger.ts';
import { draftTitle, HeadMismatch, publish } from '../src/publisher.ts';
import { reviewDraft, verifyBatch } from '../src/omega/verify-batch.ts';
import { safePath } from '../src/safe-path.ts';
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
  return { repoDir, task, fixAttempt, seeds, git };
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

test('a passing target cannot hide a sibling regression on a fresh seed', async t => {
  const args = setup(t);
  let calls = 0;
  const result = await verify({ ...args, runner: async ({ seed }) => {
    const target = { testId: args.task.testId, seed, order: 0, startedAt: '', endedAt: '', durationMs: 1,
      outputTail: '', outcome: ++calls === 1 ? 'fail' as const : 'pass' as const };
    return [target, { ...target, testId: 'sibling', order: 1, outcome: seed === 6 ? 'fail' : 'pass' }];
  } });
  assert.equal(result.verdict, 'REPLAY_FAILED');
  assert.match(result.evidence.replay.at(-1)!.outputTail, /sibling_regression: sibling/);
});

test('interruption resumes only samples bound to the deterministic candidate', async t => {
  const args = setup(t);
  const history: NonNullable<Parameters<typeof verify>[0]['history']> = [];
  let candidate = '';
  let budget = 10000;
  const first = await verify({ ...args, remainingMs: () => budget,
    onCandidate: sha => { candidate = sha; },
    onSample(stage, sample) {
      assert.equal(sample.candidateSha, candidate);
      history.push({ stage, sample });
      if (stage === 'replay') budget = 0;
    } });
  assert.equal(first.verdict, 'VERIFY_INTERRUPTED');
  assert.equal(history.length, 2);
  history.push({ stage: 'replay', sample: { ...history[1]!.sample, candidateSha: 'other', seed: 5, outcome: 'fail' } });
  const executed: number[] = [];
  const resumed = await verify({ ...args, history, onSample: (_, sample) => executed.push(sample.seed) });
  assert.equal(resumed.verdict, 'REPLAY_OK');
  assert.equal(resumed.candidateSha, candidate);
  assert.deepEqual(executed, [5, 6]);
  // A crash recorded seed 5 as an error. It runs again, but a recorded failure still counts.
  const again: number[] = [];
  const own = (outcome: 'error' | 'fail') => [...history, { stage: 'replay' as const, sample: { ...history[1]!.sample, seed: 5, outcome } }];
  assert.equal((await verify({ ...args, history: own('error'), onSample: (_, sample) => again.push(sample.seed) })).verdict, 'REPLAY_OK');
  assert.deepEqual(again, [5, 6]);
  assert.equal((await verify({ ...args, history: own('fail') })).verdict, 'REPLAY_FAILED');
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
      seed, order: 0, outcome: seed === 4 || seed === 25 ? 'fail' as const : 'pass' as const,
      startedAt: new Date(0).toISOString(), endedAt: new Date(1).toISOString(),
      durationMs: 1, outputTail: 'fixture' }] : [] };
  await runShift(options);
  await runShift({ ...options, resume: true });
  const rows = ledger(runDir, 'events');
  assert.deepEqual(rows.filter(e => e.action === 'verification_finished').map(e => e.state), ['REPLAY_OK']);
  assert.equal(rows.filter(e => e.action === 'verification_sample').length, 22);
  assert.equal(rows.filter(e => e.action === 'publication_finished').length, 1);
  assert.equal(ledger(runDir, 'receipts').length, 1);
  assert.equal(existsSync(join(runDir, 'effects.jsonl')), false);

  const audit = verifyRun(runDir);
  assert.ok(audit.ok, audit.summary);

  // Resume after a recorded push, with a local ref standing in for the remote branch.
  const [receipt] = ledger(runDir, 'receipts');
  const { branch, candidateSha } = receipt!.change as { branch: string; candidateSha: string };
  let remote = `${candidateSha}\trefs/heads/${branch}`;
  for (const phase of ['INTENT', 'DONE']) {
    appendLine(join(runDir, 'effects.jsonl'), { kind: 'push', phase, externalId: candidateSha,
      effectKey: effectKey(String(receipt!.taskId), 'push', candidateSha) });
  }
  process.env.FLAKELEDGER_GH = 'node test/fakes/fake-gh.ts';
  t.after(() => { delete process.env.FLAKELEDGER_GH; });
  writeFileSync(join(repoDir, 'fail-create'), '');
  const publishing = { ...options, resume: true, publish: true, maxSeed: 26, sliceSeeds: 25,
    async gitRemote(...args: string[]) {
      assert.deepEqual(args, ['ls-remote', '--heads', 'origin', `refs/heads/${branch}`]);
      return remote;
    } };
  const replayed25 = (e: Record<string, unknown>) => e.action === 'verification_sample' && e.stage === 'replay' &&
    (e.sample as { seed: number }).seed === 25;
  await runShift({ ...publishing, now: () => ledger(runDir, 'events').some(replayed25) ? 120_000 : 0 });
  const interrupted = ledger(runDir, 'events').findLast(e => e.action === 'verification_finished');
  assert.equal(interrupted?.state, 'VERIFY_INTERRUPTED');
  assert.equal(existsSync(join(repoDir, 'calls.json')), false);
  await runShift(publishing);
  const events = ledger(runDir, 'events');
  const failure = events.find(e => e.action === 'publish_failed');
  assert.equal(failure?.reason, 'Publication command failed');
  assert.equal(events.filter(e => e.action === 'publishing_suspended').length, 1);
  assert.ok(ledger(runDir, 'attempts').some(row => row.seed === 26));
  assert.equal(events.filter(e => e.action === 'publish_failed').length, 1);
  const latest = ledger(runDir, 'receipts').at(-1)!;
  assert.deepEqual((latest.test as { failedSeeds: number[] }).failedSeeds, [4, 25]);
  assert.deepEqual(events.filter(replayed25).map(e => e.candidateSha), [failure?.candidateSha]);
  assert.deepEqual(ledger(runDir, 'effects').map(e => [e.kind, e.phase]),
    [['push', 'INTENT'], ['push', 'DONE'], ['pr', 'INTENT']]);
  assert.deepEqual(JSON.parse(readFileSync(join(repoDir, 'calls.json'), 'utf8')).map((args: string[]) => args[1]), ['list', 'create']);
  remote = '';
  await runShift(publishing);
  const mismatch = ledger(runDir, 'events').findLast(e => e.action === 'publication_finished');
  assert.equal(mismatch?.state, 'NEEDS_REVIEW');
  assert.equal(mismatch?.reason, 'Remote branch missing');
  assert.equal(mismatch?.url, undefined);
});

function interruptedShift(t: TestContext, mode?: string, otherId = 'fixture/flaky/order.test.ts#checkout includes the product price') {
  const { repoDir, task } = setup(t);
  const runDir = join(repoDir, 'run');
  process.env.FLAKELEDGER_TIRION = 'node test/fakes/fake-tirion.ts';
  if (mode) process.env.TIRION_FAKE_EXIT = mode;
  t.after(() => {
    delete process.env.FLAKELEDGER_TIRION;
    delete process.env.TIRION_FAKE_EXIT;
  });
  const other = { file: otherId.split('#')[0]!, testId: otherId };
  const options = { repoDir, runDir, minutes: 3, maxSeed: 4,
    runner: async ({ file, seed }: { file: string; seed: number }) => [task, other].filter(row => row.file === file).map(row => ({
      testId: row.testId, seed, order: 0, outcome: seed === (row === other ? 5 : 4) ? 'fail' as const : 'pass' as const,
      startedAt: new Date(0).toISOString(), endedAt: new Date(1).toISOString(), durationMs: 1, outputTail: 'fixture' })) };
  // The first shift runs out of time as soon as the patch is saved.
  const first = () => runShift({ ...options, now: () => existsSync(join(runDir, 'events.jsonl')) &&
    ledger(runDir, 'events').some(e => e.action === 'fix_finished') ? 180_000 : 0 });
  return { options, runDir, task, other, first };
}

test('resume replays a saved patch before a new Tirion call can spend the budget', async t => {
  const { options, runDir, task, other, first } = interruptedShift(t, 'repair-random');
  await first();
  await runShift({ ...options, resume: true, maxSeed: 6 });
  const events = ledger(runDir, 'events');
  const states = events.filter(e => e.action === 'verification_finished' && e.testId === task.testId).map(e => e.state);
  assert.deepEqual(states, ['VERIFY_INTERRUPTED', 'REPLAY_OK']);
  const verified = events.findIndex(e => e.action === 'verification_finished' && e.state === 'REPLAY_OK');
  const next = events.findIndex(e => e.action === 'fix_started' && e.testId === other.testId);
  assert.ok(verified > 0 && next > verified, `verified at ${verified}, next fix at ${next}`);
});

test('an interrupted replay does not use up the retry after the first real failure', async t => {
  const { options, runDir, task, first } = interruptedShift(t);
  await first();
  await runShift({ ...options, resume: true });
  const events = ledger(runDir, 'events').filter(e => e.testId === task.testId);
  assert.deepEqual(events.filter(e => e.action === 'verification_finished').map(e => e.state),
    ['VERIFY_INTERRUPTED', 'REPLAY_FAILED', 'NEEDS_REVIEW']);
  assert.deepEqual(events.filter(e => e.action === 'fix_started').map(e => e.attempt), [1, 2]);
});

test('a second repair leaves replay time for the patch already waiting', async t => {
  const { options, runDir, task, other } = interruptedShift(t, 'repair-random',
    'fixture/flaky/clock.test.ts#receipt uses the customer calendar day');
  const start = () => existsSync(join(runDir, 'events.jsonl')) &&
    ledger(runDir, 'events').some(e => e.action === 'fix_finished' && e.state === 'PATCHED') ? 20_000 : 0;
  await runShift({ ...options, maxSeed: 6, now: start });
  const events = ledger(runDir, 'events');
  const replay = events.findIndex(e => e.action === 'verification_finished' && e.testId === task.testId);
  const between = events.slice(events.findIndex(e => e.state === 'PATCHED'), replay);
  assert.ok(replay > 0);
  assert.equal(between.some(e => e.action === 'fix_started' && e.testId === other.testId), false);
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
  return { runDir, receipt, task, fix, result };
}

test('draft title fits 100 characters', () => {
  assert.equal(draftTitle('x'.repeat(120)), `Fix flaky test: ${'x'.repeat(84)}`);
});

test('new receipts use readable slugs; resume preserves legacy receipt and branch identity', async t => {
  const { runDir, receipt, task, fix, result } = await prepare(t);
  assert.match(receipt.taskId, /^random-[a-f0-9]{12}$/);
  const file = 'test/My_Catalog.test.js';
  const target = { ...task, file, testId: file, hypothesis: 'unknown' };
  const hash = (data: unknown) => createHash('sha256').update(JSON.stringify(data)).digest('hex');
  const suffix = hash(['run', file]).slice(0, 12);
  const build = () => buildReceipt('run', target, fix, result, undefined, runDir);
  const fresh = build();
  assert.equal(fresh.taskId, `my-catalog-${suffix}`);
  const taskId = `unknown-${suffix}`;
  const receiptId = hash(['run', taskId, result.candidateSha, result.evidence.failingSeeds, result.evidence.freshSeeds]);
  const legacy = { ...fresh, taskId, receiptId, change: { ...fresh.change, branch: `fix/${taskId}` } };
  await publish({ runDir, repoDir: runDir, receipt: legacy });
  const resumed = build();
  assert.deepEqual(resumed, legacy);
  await publish({ runDir, repoDir: runDir, receipt: resumed });
  assert.equal(ledger(runDir, 'receipts').length, 1);
});

function ledger(dir: string, name: string) {
  const rows = loadLines(join(dir, `${name}.jsonl`)).records;
  assert.deepEqual(verifyChain(rows), { ok: true });
  return rows;
}

for (const point of ['push-intent', 'pr-intent']) test(`push URL change after ${point} blocks the effect`, async t => {
  const { runDir, receipt } = await prepare(t);
  const { repoDir, git } = repository(t);
  git('remote', 'add', 'origin', 'first');
  writeFileSync(join(runDir, 'manifest.json'), JSON.stringify({ runId: 'run', target: true, expectedVerdicts: [],
    originFingerprint: createHash('sha256').update('first').digest('hex') }));
  process.env.FLAKELEDGER_GH = 'node test/fakes/fake-gh.ts';
  t.after(() => { delete process.env.FLAKELEDGER_GH; });
  const calls: string[] = [];
  await assert.rejects(publish({ runDir, repoDir, receipt, publish: true,
    chaos(current) {
      if (current === point) git('remote', 'set-url', '--push', 'origin', 'second');
    },
    async gitRemote(...args) {
      calls.push(args[0]!);
      return `${receipt.change.candidateSha}\trefs/heads/${receipt.change.branch}`;
    } }), /Remote changed/);
  assert.deepEqual(calls, point === 'push-intent' ? [] : ['push', 'ls-remote']);
  assert.equal(existsSync(join(repoDir, 'calls.json')), false);
  assert.equal(ledger(runDir, 'events').at(-1)?.action, 'remote_changed');
  assert.equal(ledger(runDir, 'effects').at(-1)?.phase, 'INTENT');
});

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

for (const status of ['OK', 'ERROR']) {
  test(`draft gate ${status}: persist the decision once, reconcile edits and reject changed heads`, async t => {
    const { runDir, receipt } = await prepare(t);
    process.env.FLAKELEDGER_GH = 'node test/fakes/fake-gh.ts';
    t.after(() => { delete process.env.FLAKELEDGER_GH; });
    await publish({ runDir, repoDir: runDir, receipt });
    const pr = safePath(runDir, 'pr.json');
    const url = 'draft/1';
    const headRefOid = receipt.change.candidateSha;
    writeFileSync(pr, JSON.stringify([{ number: 1, url, headRefOid }]));
    let calls = 0;
    let budget = 0;
    const batch = { runDir, event() {}, fixer: { repoDir: runDir, signal: new AbortController().signal,
      remainingMs: () => budget, onReady() {} }, publisher: { suspended: false, sonarFetch: async (url: URL | RequestInfo) => {
        if (String(url).includes('/issues/search')) return Response.json({ issues: [] });
        if (String(url).includes('/project_pull_requests/')) return Response.json({ pullRequests: [] });
        calls++;
        return Response.json({ projectStatus: { status, revision: headRefOid, conditions: [
          { status: 'ERROR', metricKey: 'new_coverage', comparator: 'LT', actualValue: '65', errorThreshold: '80' },
        ] } });
      } } };
    const review = () => reviewDraft(batch, receipt, url);
    assert.equal(await review(), undefined);
    assert.equal(ledger(runDir, 'receipts').length, 1);
    budget = 5000;
    let checks = 0;
    const stops: string[] = [];
    const stopAt = status === 'OK' ? 1 : 2;
    const interrupted = await reviewDraft({ ...batch, event: action => stops.push(action),
      fixer: { ...batch.fixer, stopRequested: () => ++checks === stopAt } }, receipt, url);
    assert.equal(interrupted, undefined);
    assert.deepEqual(stops, ['stopped_before_effect']);
    assert.equal(JSON.parse(readFileSync(pr, 'utf8'))[0].body, undefined);
    assert.equal(calls, 1);
    calls = 0;
    const decision = await review();
    assert.equal(decision?.state, status === 'OK' ? 'READY_FOR_REVIEW' : 'NEEDS_REVIEW');
    assert.equal((await review())?.state, decision?.state);
    assert.equal(calls, stopAt === 1 ? 1 : 0);
    const rows = ledger(runDir, 'receipts');
    assert.equal(rows.length, 2);
    assert.equal(rows[1]?.status, decision?.state);
    const [{ body }] = JSON.parse(readFileSync(pr, 'utf8'));
    assert.equal(body, readFileSync(safePath(runDir, `receipts/${receipt.taskId}.md`), 'utf8'));
    assert.match(body, /SonarQube gate.*pullRequest=1/);
    if (status === 'OK') assert.match(body, /^## VERIFIED/);
    else assert.match(body, /new_coverage: 65 \(failed LT 80\)/);
    const commands: string[][] = JSON.parse(readFileSync(safePath(runDir, 'calls.json'), 'utf8'));
    assert.equal(commands.filter(args => args[1] === 'edit').length, 1);
    writeFileSync(pr, JSON.stringify([{ number: 1, url, headRefOid: 'different' }]));
    await assert.rejects(review, HeadMismatch);
  });
}

const issue = { component: 'project:fixture/flaky/random.ts', line: 1, rule: 'ts:S1', severity: 'MAJOR',
  type: 'CODE_SMELL', message: 'Remove unused import' };

for (const reason of ['unchanged file', 'third attempt', 'empty issues', 'already repaired']) {
  test(`failed draft gate stays unverified: ${reason}`, async t => {
    const { runDir, receipt } = await prepare(t);
    process.env.FLAKELEDGER_GH = 'node test/fakes/fake-gh.ts';
    t.after(() => { delete process.env.FLAKELEDGER_GH; });
    if (reason === 'third attempt') receipt.tirion.attempts = 3;
    if (reason === 'already repaired') receipt.sonar.repairRounds = 1;
    const issues = reason === 'empty issues' ? [] : [issue];
    if (reason === 'unchanged file') issues.push({ ...issue, component: 'project:other.ts' });
    const url = 'draft/1';
    const headRefOid = receipt.change.candidateSha;
    writeFileSync(join(runDir, 'pr.json'), JSON.stringify([{ number: 1, url, headRefOid }]));
    const review = await reviewDraft({ runDir, event() {}, fixer: { repoDir: runDir,
      signal: new AbortController().signal, remainingMs: () => 5000, onReady() {} }, publisher: { suspended: false,
      sonarFetch: async () => Response.json({ issues, projectStatus: { revision: headRefOid, status: 'ERROR' } }) } }, receipt, url);
    assert.equal(review?.state, 'NEEDS_REVIEW');
    assert.equal(review.verification, 'UNVERIFIED');
    assert.ok('sonarIssues' in review);
    assert.equal(review.sonarIssues.length, issues.length);
    assert.deepEqual((ledger(runDir, 'receipts').at(-1)?.sonar as { issues: unknown }).issues, review.sonarIssues);
  });
}

const repairScenarios = ['direct', 'request', 'publication', 'push-intent', 'pr-intent', 'guard', 'replay'];
for (const scenario of repairScenarios) test(`Sonar repair fast-forwards one draft and verifies its new head: ${scenario}`, async t => {
  const resume = ['request', 'publication', 'push-intent', 'pr-intent'].includes(scenario);
  const { repoDir, task, git } = setup(t);
  let runDir = join(repoDir, 'run');
  process.env.FLAKELEDGER_TIRION = 'node test/fakes/fake-tirion.ts';
  process.env.TIRION_FAKE_EXIT = ['guard', 'replay'].includes(scenario) ? `repair-random-${scenario}` : 'repair-random';
  process.env.FLAKELEDGER_GH = 'node test/fakes/fake-gh.ts';
  t.after(() => {
    delete process.env.FLAKELEDGER_TIRION;
    delete process.env.TIRION_FAKE_EXIT;
    delete process.env.FLAKELEDGER_GH;
  });
  const pushes: string[] = [];
  const pr = join(repoDir, 'pr.json');
  let ref = '';
  const options = { repoDir, runDir, minutes: 3, maxSeed: 4, publish: true,
    runner: async ({ file, seed }: { file: string; seed: number }) => file === task.file ? [{ testId: task.testId,
      seed, order: 0, outcome: seed === 4 ? 'fail' as const : 'pass' as const,
      startedAt: new Date(0).toISOString(), endedAt: new Date(1).toISOString(), durationMs: 1, outputTail: 'fixture' }] : [],
    async gitRemote(...args: string[]) {
      if (args[0] === 'ls-remote') return `${pushes.at(-1)}\t${ref}`;
      const [sha, branch] = args[2]!.split(':');
      ref ||= branch!;
      assert.deepEqual(args, ['push', 'origin', `${sha}:${ref}`]);
      pushes.push(sha!);
      writeFileSync(join(repoDir, 'remote'), sha!);
      if (existsSync(pr) && scenario === 'pr-intent') writeFileSync(join(repoDir, 'delayed-head'), '');
      else if (existsSync(pr)) {
        const [draft] = JSON.parse(readFileSync(pr, 'utf8'));
        writeFileSync(pr, JSON.stringify([{ ...draft, headRefOid: sha }]));
      }
      return '';
    },
    sonarFetch: async (url: URL | RequestInfo) => String(url).includes('/issues/search') ? Response.json({ issues: [issue] }) :
      Response.json({ pullRequests: [{ key: '1', commit: { sha: pushes.at(-1) }, status: { qualityGateStatus: pushes.length === 1 ? 'ERROR' : 'OK' } }] }) };
  if (resume) {
    await runShift({ ...options, maxTirionCalls: 3, now: () =>
      existsSync(pr) && JSON.parse(readFileSync(pr, 'utf8'))[0].body ? 130_000 : 0 });
    assert.equal(pushes.length, 1);
    // Resume from either side of the durable request, before the handoff.
    const snapshot = join(repoDir, 'snapshot');
    cpSync(runDir, snapshot, { recursive: true });
    const lines = readFileSync(join(runDir, 'events.jsonl'), 'utf8').trimEnd().split('\n');
    const end = lines.findIndex(line => JSON.parse(line).action === 'sonar_repair_requested');
    assert.ok(end > 0);
    writeFileSync(join(snapshot, 'events.jsonl'), lines.slice(0, scenario === 'publication' ? end : end + 1).join('\n') + '\n');
    runDir = snapshot;
    if (scenario.endsWith('-intent')) {
      await verifyBatch({ ...options, runDir,
        fixer: { repoDir, signal: new AbortController().signal, remainingMs: () => 180_000, onReady() {} },
        event: (action, fields) => appendLine(join(runDir, 'events.jsonl'), { ts: new Date().toISOString(), action, ...fields }),
        chaos(point) { if (point === scenario) throw new Error('interrupted'); } });
      const intent = ledger(runDir, 'effects').at(-1)!;
      assert.equal(intent.phase, 'INTENT');
      assert.equal(`${intent.kind}-intent`, scenario);
      assert.equal(pushes.length, scenario === 'push-intent' ? 1 : 2);
      if (scenario === 'push-intent') {
        const receipt = JSON.parse(readFileSync(join(runDir, 'receipts.jsonl'), 'utf8').trimEnd().split('\n').at(-1)!);
        await assert.rejects(publish({ runDir, repoDir, receipt, publish: true,
          gitRemote: async () => `${'f'.repeat(40)}\t${ref}` }), HeadMismatch);
        assert.equal(ledger(runDir, 'effects').at(-1)?.hash, intent.hash);
      }
    }
  }
  const report = await runShift({ ...options, runDir, resume, maxTirionCalls: 3 });
  const events = ledger(runDir, 'events');
  assert.deepEqual(events.filter(e => e.action === 'publication_finished').map(e => e.state),
    ['SONAR_PENDING', 'SONAR_REPAIR', 'SONAR_PENDING', 'READY_FOR_REVIEW']);
  assert.equal(events.filter(e => e.action === 'sonar_repair_requested').length, 1);
  if (!resume || scenario === 'publication') assert.ok(events.some(e => e.action === 'handoff' && e.reason === 'sonar' && e.to === 'fixer'));
  assert.equal(pushes.length, 2);
  assert.equal(git('rev-parse', `${pushes[1]}^`), pushes[0]);
  assert.equal(events.findLast(e => e.action === 'fix_finished')?.parentSha, pushes[0]);
  assert.doesNotMatch(git('show', `${pushes[1]}:${task.module}`), /shuffled/);
  const calls: string[][] = JSON.parse(readFileSync(join(repoDir, 'calls.json'), 'utf8'));
  assert.equal(calls.filter(args => args[1] === 'create').length, 1);
  const sonar = ledger(runDir, 'receipts').at(-1)?.sonar as { issues: unknown[]; repairRounds: number };
  assert.equal(sonar.repairRounds, 1);
  // The rollback of a stacked repair must undo both commits, not only the follow-up.
  const [, , range] = String(ledger(runDir, 'receipts').at(-1)?.revert).split(' ');
  assert.equal(git('diff', `${pushes[1]}`, `${range!.split('..')[0]}`), git('diff', `${pushes[1]}`, task.baseCommit));
  assert.equal(git('rev-list', '--count', range!), '2');
  assert.equal(sonar.issues.length, 1);
  assert.match(report, /SonarQube issues sent back to Tirion: 1; round result: READY_FOR_REVIEW/);
  const audit = verifyRun(runDir);
  assert.ok(audit.ok, audit.summary);
  assert.equal(audit.heads?.get('draft/1'), pushes[1]);
  if (scenario.endsWith('-intent')) {
    assert.ok(ledger(runDir, 'effects').some(e => e.phase === 'RECONCILED' && `${e.kind}-intent` === scenario));
    if (scenario === 'pr-intent') assert.equal(calls.filter(args => args[1] === 'list').length, 4);
  }
  if (scenario === 'guard' || scenario === 'replay') {
    assert.equal(events.findLast(e => e.action === 'fix_finished')?.attempt, 3);
    assert.ok(events.some(e => e.state === (scenario === 'guard' ? 'REJECTED_BY_GUARD' : 'REPLAY_FAILED')));
  }
  if (scenario === 'direct') {
    for (const change of [{ action: 'missing' }, { candidateSha: pushes[1] }, { testId: 'other' }, { attempt: 2 }]) {
      const copy = join(repoDir, `invalid-${Object.keys(change)[0]}`);
      cpSync(runDir, copy, { recursive: true });
      const path = join(copy, 'events.jsonl');
      writeFileSync(path, '');
      for (const e of events) appendLine(path, e.action === 'sonar_repair_requested' ? { ...e, ...change } : e);
      assert.match(verifyRun(copy).summary, /effects and receipts/);
    }
  }
});

function runPublisher(runDir: string, ...args: string[]) {
  return spawnSync(resolveExecutable(process.execPath), [join(import.meta.dirname, 'fakes', 'publish.ts'), ...args],
    { cwd: runDir, encoding: 'utf8', timeout: 30_000 });
}

test('a created PR with another head never gets a DONE effect', async t => {
  const { runDir } = await prepare(t);
  writeFileSync(join(runDir, 'wrong-head'), '');
  const result = runPublisher(runDir);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /No matching PR head/);
  assert.equal(ledger(runDir, 'effects').at(-1)?.phase, 'INTENT');
});

for (const scenario of ['once', 'push-intent', 'pr-intent', 'lost response']) {
  test(`draft publication: ${scenario}, resume never duplicates an effect`, async t => {
    const { runDir } = await prepare(t);
    const run = (...args: string[]) => runPublisher(runDir, ...args);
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
    if (scenario === 'lost response') assert.deepEqual(calls.map(args => args[1]), ['list', 'create', 'list']);
  });
}

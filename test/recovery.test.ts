import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import { repository } from './fakes/repository.ts';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { appendLine, loadLines, verifyChain } from '../src/ledger.ts';
import { loadManifest } from '../src/manifest.ts';

function temp(t: TestContext) {
  return join(repository(t, true).repoDir, 'run');
}

function node(...args: string[]) {
  return withModel('echo', ...args);
}

function withModel(model: string, ...args: string[]) {
  const result = spawnSync(process.execPath, args, { encoding: 'utf8', timeout: 150_000, killSignal: 'SIGKILL',
    env: { ...process.env, FLAKELEDGER_MODEL: model, FLAKELEDGER_TIRION: 'node test/fakes/fake-tirion.ts' } });
  assert.equal(result.error, undefined);
  return result;
}

function cli(dir: string, command: 'run' | 'resume', killAfter?: number, point?: string, model = 'echo', maxSeed = 4) {
  const args = [join(dir, '..', 'bin', 'flakeledger.ts'), command, '--run-dir', dir, '--minutes', '2', '--max-seed', String(maxSeed)];
  if (killAfter) args.push('--chaos-kill-after', String(killAfter));
  if (point) args.push('--chaos-kill-at', point);
  const marker = join(dir, '.exit-marker');
  rmSync(marker, { force: true });
  const result = withModel(model, '--import', './scripts/exit-sentinel.ts', ...args);
  if (killAfter || point) {
    assert.notEqual(result.status, 0, result.stderr);
    if (process.platform !== 'win32') assert.equal(result.signal, 'SIGKILL', result.stderr);
    assert.equal(existsSync(marker), false);
  } else {
    assert.equal(result.status, 0, result.stderr);
    assert.equal(existsSync(marker), true);
  }
}

function ledger(dir: string, name: string) {
  const { records, droppedTail } = loadLines(join(dir, `${name}.jsonl`));
  assert.equal(droppedTail, false);
  assert.deepEqual(verifyChain(records), { ok: true });
  return records;
}

function summary(dir: string) {
  const attempts = ledger(dir, 'attempts');
  assert.equal(attempts.length, loadManifest().length * 4);
  assert.equal(new Set(attempts.map(row => row.runKey)).size, attempts.length);
  const work = ledger(dir, 'events').filter(e => e.action === 'attempt_done');
  assert.deepEqual(work.map(e => e.runKey).sort(), attempts.map(a => a.runKey).sort());
  const report = readFileSync(join(dir, 'morning-report.md'), 'utf8');
  const verdicts = report.match(/## Verdicts\n\n(.+)/)?.[1];
  assert.ok(verdicts);
  assert.match(report, /Counts reconcile/);
  return { verdicts, outcomes: attempts.map(row => [row.runKey, row.outcome]) };
}

for (const point of ['attempt-appended', 'attempt-done']) {
  test(`kill at ${point} five resumes to the same verdicts as an uninterrupted run`, t => {
    verifyRecovery(t, point);
  });
}

function verifyRecovery(t: TestContext, point: string) {
  const dir = temp(t);
  cli(dir, 'run', 5, point);
  const before = ledger(dir, 'attempts');
  assert.equal(before.length, 5);
  const events = ledger(dir, 'events');
  const needsRepair = point === 'attempt-appended';
  assert.deepEqual(events.map(e => e.action), ['shift_started', 'workflow.checkpointed', ...Array(needsRepair ? 4 : 5).fill('attempt_done')]);
  assert.ok(existsSync(join(dir, '.lock')));
  assert.ok(!existsSync(join(dir, 'morning-report.md')));

  cli(dir, 'resume');
  assert.deepEqual(ledger(dir, 'attempts').slice(0, 5), before);
  const after = ledger(dir, 'events');
  assert.equal(after.at(-1)?.action, 'shift_finished');
  assert.deepEqual(after.filter(e => e.reconciled === true).map(e => [e.action, e.runKey]),
    needsRepair ? [['attempt_done', before.at(-1)?.runKey]] : []);
  const recoveries = after.filter(e => e.action === 'recovery');
  assert.equal(recoveries.length, 1);
  const recovery = recoveries[0]!;
  assert.equal(recovery.lastSeq, 5);
  assert.equal(recovery.lastHash, before.at(-1)?.hash);
  assert.equal(recovery.lastEventSeq, events.length);
  assert.equal(recovery.lastEventHash, events.at(-1)?.hash);
  assert.equal(recovery.completedRunKeys, 5);
  assert.equal(recovery.droppedTail, false);
  assert.ok(typeof recovery.restartToFirstAttemptMs === 'number' && recovery.restartToFirstAttemptMs >= 0);
  const report = readFileSync(join(dir, 'morning-report.md'), 'utf8');
  assert.ok(report.includes(`recovery at ${recovery.ts}: attempt seq 5, hash ${recovery.lastHash}`));
  const check = node('scripts/check-recovery.ts', dir);
  assert.equal(check.status, 0, check.stderr);
  assert.match(check.stdout, /Duplicate runKeys: 0/);
  assert.match(check.stdout, /attempts hash chain: OK/);
  assert.match(check.stdout, /events hash chain: OK/);
  const baseline = temp(t);
  cli(baseline, 'run');
  assert.deepEqual(summary(dir), summary(baseline));

  // Keep both chains valid and the finish event last, isolating the work-event check.
  const file = join(dir, 'events.jsonl');
  const first = before[0]!.runKey;
  for (const [reason, key] of [['Duplicate', first], ['Orphan', 'orphan'], ['Missing', undefined]] as const) {
    truncateSync(file, 0);
    for (const row of after.slice(0, -1)) {
      if (reason !== 'Missing' || row.runKey !== first) appendLine(file, row);
    }
    if (key !== undefined) appendLine(file, { action: 'attempt_done', runKey: key });
    appendLine(file, after.at(-1)!);
    const invalid = node('scripts/check-recovery.ts', dir);
    assert.equal(invalid.status, 1);
    assert.match(invalid.stderr, new RegExp(`${reason} attempt_done`));
  }
}

test('Omega resumes past input and then past the durable Hunter batch without repeating either', t => {
  const dir = temp(t);
  const checkpoint = () => JSON.parse(readFileSync(join(dir, 'omega-checkpoint.json'), 'utf8'));
  cli(dir, 'run', 1, 'omega-checkpoint', 'google:offline-test');
  assert.deepEqual(checkpoint().completedNodeIds, ['input']);
  assert.deepEqual(ledger(dir, 'events').at(-1)?.checkpoint, checkpoint());
  assert.equal(ledger(dir, 'attempts').length, 0);

  writeFileSync(join(dir, 'omega-checkpoint.json'), '{broken');
  cli(dir, 'resume', 1, 'omega-checkpoint');
  assert.deepEqual(checkpoint().completedNodeIds, ['input', 'attempts']);
  const attempts = ledger(dir, 'attempts');
  assert.equal(attempts.length, 4 * loadManifest().length);
  // Simulate a crash after syncing history but before replacing the snapshot.
  rmSync(join(dir, 'omega-checkpoint.json'));
  cli(dir, 'resume');
  assert.deepEqual(ledger(dir, 'attempts'), attempts);
  summary(dir);
  const events = ledger(dir, 'events');
  const checkpoints = events.filter(e => e.action === 'workflow.checkpointed');
  assert.deepEqual(checkpoints.map(e => (e.checkpoint as { superstep: number }).superstep), [0, 1, 2, 3, 4, 5, 6, 7, 7]);
  assert.deepEqual(checkpoints.at(-1)?.checkpoint, checkpoint());
  assert.equal(checkpoint().phase, 'finished');
  assert.deepEqual(events.filter(e => e.action === 'handoff' && !e.testId).map(e => [e.from, e.to]),
    [['hunter', 'fixer'], ['fixer', 'verifier'], ['verifier', 'reporter']]);
  const { nodes } = checkpoint().state;
  assert.equal(nodes.classify.content.attempts, attempts.length);
  const patched = events.filter(e => e.action === 'fix_finished');
  assert.ok(patched.length > 0 && patched.every(e => e.state === 'PATCHED'));
  assert.deepEqual(nodes.fixer.content, { candidates: patched.filter(e => e.attempt === 1).map(e => e.diffHash) });
  const checks = events.filter(e => e.action === 'verification_finished');
  assert.deepEqual(nodes.verifier.content, { verdicts: checks.map(e => e.verdict) });
  assert.equal(checks.length, patched.length);
  assert.ok(checks.every(e => e.verdict === 'REPLAY_FAILED' && e.replayTail));
  assert.ok(events.some(e => e.action === 'handoff' && e.to === 'fixer' && e.replayTail));
  assert.ok(checks.some(e => e.state === 'NEEDS_REVIEW'));
  assert.equal(nodes.reporter.agentId, 'reporter');
  assert.deepEqual(nodes.reporter.toolResults, []);
  assert.match(readFileSync(join(dir, 'morning-report.md'), 'utf8'),
    /Counts reconcile[^\n]+\n\n## Reporter note \(model-written, not evidence\)\n\nEcho: Review [^\n]+\n$/);
});

test('a higher resume limit completes the checkpointed slice before extending Hunter', t => {
  const dir = temp(t);
  cli(dir, 'run', 2, 'omega-checkpoint', 'echo', 1);
  const original = ledger(dir, 'attempts');
  assert.equal(original.length, loadManifest().length);
  cli(dir, 'resume', undefined, undefined, 'echo', 2);
  const attempts = ledger(dir, 'attempts');
  assert.deepEqual(attempts.slice(0, original.length), original);
  assert.deepEqual(attempts.slice(original.length).map(a => a.seed), original.map(() => 2));
  assert.equal(new Set(attempts.map(a => a.runKey)).size, attempts.length);
  const events = ledger(dir, 'events');
  const reports = events.filter(e => e.action === 'report_summary');
  assert.equal(reports.length, 2);
  assert.notEqual(reports[0]!.slice, reports[1]!.slice);
  const additional = events.find(e => e.runKey === attempts[original.length]!.runKey)!;
  assert.ok(reports[0]!.seq < additional.seq && additional.seq < reports[1]!.seq);
  assert.match(readFileSync(join(dir, 'morning-report.md'), 'utf8'), new RegExp(`Attempts run: ${attempts.length} `));
});

test('run and resume accept --no-fix without reserving any repairs', t => {
  const dir = temp(t);
  for (const command of ['run', 'resume']) {
    const result = node(join(dir, '..', 'bin', 'flakeledger.ts'), command, '--run-dir', dir,
      '--minutes', '2', '--max-seed', '4', '--no-fix');
    assert.equal(result.status, 0, result.stderr);
  }
  assert.ok(!ledger(dir, 'events').some(e => e.action === 'fix_started'));
  assert.match(readFileSync(join(dir, 'morning-report.md'), 'utf8'), /intermittent: [1-9]/);
});

test('a real PATCHING kill spends the reservation and resume cleans up before attempt two', t => {
  const dir = temp(t);
  cli(dir, 'run', 1, 'fix-started');
  const start = ledger(dir, 'events').at(-1)!;
  assert.equal(start.action, 'fix_started');
  const reservations = () => ledger(dir, 'events').filter(e => e.action === 'budget_hold');
  assert.equal(reservations().length, 1);
  const root = join(dir, '..', '.flakeledger', 'worktrees');
  assert.ok(readdirSync(root).some(name => name.endsWith('-a1')));
  cli(dir, 'resume');
  assert.equal(reservations()[1]?.used, 2);
  const events = ledger(dir, 'events').filter(e => e.testId === start.testId && e.action === 'fix_finished');
  assert.deepEqual(events.map(e => [e.attempt, e.state]), [[1, 'INTERRUPTED'], [2, 'PATCHED'], [3, 'PATCHED']]);
  const checks = ledger(dir, 'events').filter(e => e.testId === start.testId && e.action === 'verification_finished');
  assert.deepEqual(checks.map(e => e.state), ['REPLAY_FAILED', 'NEEDS_REVIEW']);
  assert.deepEqual(readdirSync(root), []);
  assert.ok(!existsSync(join(dir, '..', '.git', 'refs', 'heads', String(start.branch))));
  assert.match(readFileSync(join(dir, 'morning-report.md'), 'utf8'), /INTERRUPTED/);
});

test('a point alone kills at its first occurrence', t => {
  const dir = temp(t);
  cli(dir, 'run', undefined, 'attempt-done');
  assert.equal(ledger(dir, 'attempts').length, 1);
  assert.equal(ledger(dir, 'events').at(-1)?.action, 'attempt_done');
});

test('resume drops a torn attempt and counts its own new writes before another kill', t => {
  const dir = temp(t);
  cli(dir, 'run', 5);
  const file = join(dir, 'attempts.jsonl');
  const bytes = readFileSync(file);
  const start = bytes.lastIndexOf(10, bytes.length - 2) + 1;
  truncateSync(file, Math.floor((start + bytes.length) / 2));
  assert.ok(loadLines(file).droppedTail);
  cli(dir, 'resume', 2);
  assert.equal(ledger(dir, 'attempts').length, 6);
  cli(dir, 'resume');
  const recoveries = ledger(dir, 'events').filter(e => e.action === 'recovery');
  assert.deepEqual(recoveries.map(e => [e.completedRunKeys, e.droppedTail]), [[4, true], [6, false]]);
  summary(dir);
});

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, truncateSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { loadLines, verifyChain } from '../src/ledger.ts';
import { loadManifest } from '../src/manifest.ts';

function temp(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'recovery-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function cli(dir: string, command: 'run' | 'resume', killAfter?: number) {
  const args = ['bin/flakeledger.ts', command, '--run-dir', dir, '--minutes', '2', '--max-seed', '4'];
  if (killAfter) args.push('--chaos-kill-after', String(killAfter));
  const result = spawnSync(process.execPath, args, { encoding: 'utf8', timeout: 150_000 });
  assert.ifError(result.error);
  if (!killAfter) assert.equal(result.status, 0, result.stderr);
  else if (process.platform === 'win32') assert.equal(result.status, 137, result.stderr);
  else assert.equal(result.signal, 'SIGKILL', result.stderr);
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
  const report = readFileSync(join(dir, 'morning-report.md'), 'utf8');
  const verdicts = report.match(/## Verdicts\n\n(.+)/)?.[1];
  assert.ok(verdicts);
  assert.match(report, /Counts reconcile/);
  return { verdicts, outcomes: attempts.map(row => [row.runKey, row.outcome]) };
}

test('a real kill at attempt five resumes to the same verdicts as an uninterrupted run', t => {
  const dir = temp(t);
  cli(dir, 'run', 5);
  const before = ledger(dir, 'attempts');
  assert.equal(before.length, 5);
  const events = ledger(dir, 'events');
  assert.deepEqual(events.map(e => e.action), ['shift_started', ...Array(4).fill('attempt_done')]);
  assert.ok(existsSync(join(dir, '.lock')));
  assert.ok(!existsSync(join(dir, 'morning-report.md')));

  cli(dir, 'resume');
  assert.deepEqual(ledger(dir, 'attempts').slice(0, 5), before);
  const after = ledger(dir, 'events');
  assert.equal(after.at(-1)?.action, 'shift_finished');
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
  const check = spawnSync(process.execPath, ['scripts/check-recovery.ts', dir], { encoding: 'utf8' });
  assert.equal(check.status, 0, check.stderr);
  assert.match(check.stdout, /Duplicate runKeys: 0/);
  assert.match(check.stdout, /attempts hash chain: OK/);
  assert.match(check.stdout, /events hash chain: OK/);
  const baseline = temp(t);
  cli(baseline, 'run');
  assert.deepEqual(summary(dir), summary(baseline));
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

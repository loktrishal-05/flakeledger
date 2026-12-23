import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { pathToFileURL } from 'node:url';
import { repository } from './fakes/repository.ts';
import { appendLine, loadLines, runKey, verifyChain } from '../src/ledger.ts';
import { loadManifest } from '../src/manifest.ts';
import { createCrew, verifierTarget } from '../src/omega/crew.ts';
import { runFile } from '../src/runner.ts';
import { readManifest } from '../src/shift.ts';

let main: typeof import('../src/cli.ts').main;
let runShift: typeof import('../src/shift.ts').runShift;
const { repoDir } = repository(test, true);
test.before(async () => {
  const source = (file: string) => pathToFileURL(join(repoDir, 'src', file)).href;
  ({ main } = await import(source('cli.ts')));
  ({ runShift } = await import(source('shift.ts')));
});

process.env.FLAKELEDGER_ALLOW_ABSOLUTE_RUNDIR = '1';
process.env.FLAKELEDGER_TIRION = 'node test/fakes/fake-tirion.ts';

function temp(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'hunter-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('only verifier can request another fix and the third attempt ends retries', () => {
  const crew = createCrew('echo');
  assert.deepEqual(crew.hunter.spec.handoffs, ['fixer']);
  assert.deepEqual(crew.fixer.spec.handoffs, ['verifier']);
  assert.deepEqual(crew.verifier.spec.handoffs, ['reporter', 'fixer']);
  assert.deepEqual(crew.reporter.spec.tools, []);
  assert.deepEqual([1, 2, 3].map(n => verifierTarget(true, n)), ['fixer', 'fixer', 'reporter']);
  assert.equal(verifierTarget(false, 1), 'reporter');
});

test('three seeds in manifest order, then resume with no repeated work', async t => {
  const model = process.env.FLAKELEDGER_MODEL;
  delete process.env.FLAKELEDGER_MODEL;
  t.after(() => { if (model !== undefined) process.env.FLAKELEDGER_MODEL = model; });
  const dir = temp(t);
  const args = ['--run-dir', dir];
  assert.equal(await main(['run', ...args, '--minutes', '1', '--max-seed', '3']), 0);
  const read = (name: string) => readFileSync(join(dir, name), 'utf8');
  const original = read('manifest.json');
  const manifest = JSON.parse(original);
  assert.equal(Date.parse(manifest.startUtc), Date.parse(manifest.startIst));
  assert.equal(manifest.node, process.version);
  assert.equal(manifest.platform, process.platform);
  assert.match(manifest.commit, /^[a-f0-9]{40,64}$/);
  const attempts = read('attempts.jsonl');
  const { records } = loadLines(join(dir, 'attempts.jsonl'));
  assert.ok(verifyChain(records).ok);
  assert.deepEqual(records.map(r => [r.seed, r.testId]), [1, 2, 3].flatMap(seed =>
    loadManifest().map(entry => [seed, entry.testId])));
  assert.equal(new Set(records.map(r => r.runKey)).size, 21);
  for (const row of records) {
    assert.equal(row.commit, manifest.commit);
    assert.equal(row.runKey, runKey(manifest.commit, String(row.testId), Number(row.seed), Number(row.order)));
    if (String(row.testId).includes('#checkout')) assert.equal(row.order, row.outcome === 'fail' ? 0 : 1);
  }
  const errors = t.mock.method(console, 'error', () => {});
  assert.equal(await main(['run', ...args, '--minutes', '1']), 2);
  assert.match(String(errors.mock.calls[0]?.arguments[0]), /use resume/);
  assert.equal(read('manifest.json'), original);
  appendFileSync(join(dir, 'events.jsonl'), '{');
  assert.equal(await main(['resume', ...args]), 0);
  assert.equal(read('attempts.jsonl'), attempts);
  assert.equal(typeof manifest.dirty, 'boolean');
  assert.deepEqual(manifest.expectedVerdicts, loadManifest().map(({ testId, expectedVerdict }) =>
    ({ testId, expectedVerdict })));
  assert.equal(Date.parse(manifest.endedAtUtc), Date.parse(manifest.endedAtIst));
  const resumed = readManifest(dir);
  assert.deepEqual(resumed, { ...manifest, endedAtUtc: resumed.endedAtUtc, endedAtIst: resumed.endedAtIst });
  assert.equal(Date.parse(resumed.endedAtUtc!), Date.parse(resumed.endedAtIst!));
  const events = loadLines(join(dir, 'events.jsonl')).records;
  assert.ok(verifyChain(events).ok);
  assert.equal(events.at(-1)?.ts, resumed.endedAtUtc);
  const pipeline = ['workflow.checkpointed', ...Array(3).fill(['handoff', 'workflow.checkpointed']).flat(),
    'workflow.checkpointed', 'report_summary', ...Array(3).fill('workflow.checkpointed'), 'shift_finished'];
  assert.deepEqual(events.map(e => e.action), ['shift_started', 'workflow.checkpointed', ...Array(21).fill('attempt_done'),
    ...pipeline, 'resumed', 'workflow.checkpointed', 'recovery', ...pipeline]);
  assert.equal(events.find(e => e.action === 'shift_finished')?.ts, manifest.endedAtUtc);
  const recovery = events.find(e => e.action === 'recovery');
  assert.equal(recovery?.restartToFirstAttemptMs, null);
  assert.equal(recovery?.droppedTail, true);
  const report = read('morning-report.md');
  assert.match(report, /Attempts run: 21/);
  for (const outcome of ['pass', 'fail', 'error']) {
    assert.ok(report.includes(`${outcome}: ${records.filter(r => r.outcome === outcome).length}`));
  }
  assert.match(report, /resumed at/);
  assert.match(report, /Counts reconcile/);
  const log = t.mock.method(console, 'log', () => {});
  assert.equal(await main(['report', ...args]), 0);
  assert.deepEqual(log.mock.calls[0]?.arguments, [report]);

  // Recover from a crash between the two records of the first file.
  const partial = temp(t);
  const ledger = join(partial, 'attempts.jsonl');
  appendLine(ledger, records[0]!);
  appendFileSync(ledger, '{');
  writeFileSync(join(partial, 'manifest.json'), original);
  await runShift({ runDir: partial, resume: true, maxSeed: 1 });
  const recovered = loadLines(ledger);
  assert.equal(recovered.droppedTail, false);
  assert.equal(loadLines(join(partial, 'events.jsonl')).records.at(-1)!.capReached, true);
  assert.deepEqual(recovered.records.map(r => r.runKey), records.slice(0, 7).map(r => r.runKey));
});

test('STOP drains a file without dispatching another file or a reporter; timer is cleared', async t => {
  const runDir = temp(t);
  const path = join(runDir, 'events.jsonl');
  t.mock.timers.enable({ apis: ['setInterval'] });
  let calls = 0;
  const report = await runShift({ runDir, minutes: 2, heartbeatSec: 0.01, runner: async args => {
    calls++;
    t.mock.timers.tick(30);
    writeFileSync(join(runDir, 'STOP'), '');
    return runFile(args);
  } });
  assert.equal(calls, 1);
  assert.match(report, /Attempts run: 2 /);
  const events = loadLines(path).records;
  assert.equal(events.at(-1)?.reason, 'stop_file');
  assert.equal(events.at(-1)?.action, 'shift_stopped');
  assert.equal(events.filter(e => e.action === 'heartbeat').length, 3);
  assert.ok(!events.some(e => e.action === 'handoff' || e.action === 'report_summary'));
  t.mock.timers.tick(50);
  assert.equal(loadLines(path).records.length, events.length);
  assert.equal(await main(['verify-run', '--run-dir', runDir]), 0);
  assert.equal(await main(['resume', '--run-dir', runDir, '--heartbeat-sec', '1', '--max-tirion-calls', '0']), 0);
  assert.equal(loadLines(path).records.at(-1)?.reason, 'stop_file');
});

test('repository .flakeledger/STOP prevents dispatch outside the checkout', async t => {
  const runDir = temp(t);
  const stop = join(repoDir, '.flakeledger', 'STOP');
  mkdirSync(join(repoDir, '.flakeledger'), { recursive: true });
  writeFileSync(stop, '', { flag: 'wx' });
  t.after(() => rmSync(stop));
  await runShift({ runDir, repoDir, minutes: 1, runner: async () => assert.fail('unexpected dispatch') });
  assert.equal(loadLines(join(runDir, 'events.jsonl')).records.at(-1)?.reason, 'stop_file');
});

test('a stop during the first file finishes both tests and separates heartbeat events', async t => {
  const runDir = temp(t);
  t.mock.timers.enable({ apis: ['setInterval'] });
  await runShift({ runDir, minutes: 1, heartbeatSec: 1, maxSeed: 1, runner: async args => {
    t.mock.timers.tick(1000);
    process.emit('SIGINT');
    assert.ok(existsSync(join(runDir, '.lock')));
    return runFile(args);
  } });
  assert.ok(!existsSync(join(runDir, '.lock')));
  const manifest = readManifest(runDir);
  assert.equal(Date.parse(manifest.endedAtUtc!), Date.parse(manifest.endedAtIst!));
  const events = loadLines(join(runDir, 'events.jsonl')).records;
  assert.equal(events.at(-1)?.action, 'shift_stopped');
  assert.equal(events.at(-1)?.ts, manifest.endedAtUtc);
  assert.equal(events.filter(e => e.action === 'attempt_done').length, 2);
  assert.ok(events.some(e => e.action === 'heartbeat' && !e.runKey));
});

test('concurrent run and resume refuse a live lock and SIGTERM releases it after reporting', async t => {
  const runDir = temp(t);
  const path = join(runDir, '.lock');
  const errors: string[] = [];
  t.mock.method(console, 'error', (message: string) => errors.push(message));
  await runShift({ runDir, minutes: 1, maxSeed: 1, runner: async () => {
    const owner = JSON.parse(readFileSync(path, 'utf8'));
    assert.equal(owner.pid, process.pid);
    assert.equal(owner.hostname, hostname());
    assert.ok(Number.isFinite(Date.parse(owner.startedAt)));
    for (const command of ['run', 'resume']) {
      assert.equal(await main([command, '--run-dir', runDir, '--minutes', '1']), 3);
      assert.match(errors.at(-1)!, /locked by active pid/);
      assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), owner);
    }
    process.emit('SIGTERM');
    return [];
  } });
  assert.ok(!existsSync(path));
  assert.ok(existsSync(join(runDir, 'morning-report.md')));
});

test('a dead local owner is recovered and manifest strings use ledger redaction', async t => {
  const runDir = join(temp(t), 'sample-private-value');
  const child = spawnSync(process.execPath, ['-e', '']);
  assert.equal(child.status, 0);
  const path = join(runDir, '.lock');
  const name = 'FLAKELEDGER_TEST_SECRET';
  const previous = process.env[name];
  process.env[name] = 'private-value';
  t.after(() => {
    if (previous === undefined) delete process.env[name];
    else process.env[name] = previous;
  });
  const options = { runDir, minutes: 1, maxSeed: 1 };
  await assert.rejects(runShift({ ...options, runner: async () => {
    assert.equal(readManifest(runDir).runId, 'sample-[REDACTED]');
    throw new Error('interrupted');
  } }), /interrupted/);
  assert.ok(!existsSync(path));
  writeFileSync(path, JSON.stringify({ pid: child.pid, hostname: hostname(), startedAt: new Date().toISOString() }));
  await runShift({ ...options, resume: true, runner: async () => [] });
  assert.ok(!existsSync(path));
  assert.equal(readManifest(runDir).runId, 'sample-[REDACTED]');
  const events = loadLines(join(runDir, 'events.jsonl')).records;
  assert.deepEqual(events.map(e => e.action), ['shift_started', 'workflow.checkpointed', 'workflow.checkpointed',
    'stale_lock_recovered', 'resumed', 'recovery', 'workflow.checkpointed',
    ...Array(3).fill(['handoff', 'workflow.checkpointed']).flat(), 'workflow.checkpointed', 'report_summary',
    ...Array(3).fill('workflow.checkpointed'), 'shift_finished']);
});

test('runner timeouts track the remaining monotonic budget with a three-second floor', async t => {
  let time = 0;
  const timeouts: number[] = [];
  const runDir = temp(t);
  await runShift({ runDir, minutes: 1, now: () => time, maxSeed: 1, runner: async args => {
    timeouts.push(args.timeoutMs);
    time = timeouts.length === 1 ? 55_000 : time + 3_000;
    return [];
  } });
  assert.deepEqual(timeouts, [10_000, 5_000, 3_000]);
  assert.equal(loadLines(join(runDir, 'events.jsonl')).records.at(-1)!.capReached, false);
});

test('Reporter failures and unsafe prose never reach checkpoints or block finalization', async t => {
  for (const text of [undefined, '', 'All tests passed.', 'Approved', 'VERIFIED', 'Merged.', 'Fixed!',
    'Review the ledger.'.padEnd(241), 'There were ten failures.', 'Attempts run: 99', 'Review the verdicts.']) {
    const runDir = temp(t);
    let calls = 0;
    const report = await runShift({ runDir, minutes: 1, maxSeed: 1, runner: async () => [], model: {
      id: 'fake', supports: ['text'], async generate() {
        calls++;
        if (text === undefined) throw new Error('HTTP 500: private-body' + 'x'.repeat(500));
        return { content: text };
      },
    } });
    assert.equal(calls, 1);
    assert.ok(readManifest(runDir).endedAtUtc);
    assert.equal(readFileSync(join(runDir, 'morning-report.md'), 'utf8'), report);
    assert.match(report, /Attempts run: 0/);
    const events = loadLines(join(runDir, 'events.jsonl')).records;
    assert.equal(events.at(-1)?.action, 'shift_finished');
    const accepted = text === 'Review the verdicts.';
    const action = !text ? 'reporter_failed' : accepted ? 'report_summary' : 'reporter_rejected';
    const notes = events.filter(e => ['report_summary', 'reporter_failed', 'reporter_rejected'].includes(String(e.action)));
    assert.deepEqual(notes.map(e => e.action), [action]);
    if (!text) assert.ok(typeof notes[0]!.message === 'string' && notes[0]!.message.length <= 300);
    if (accepted) {
      assert.ok(report.endsWith(`## Reporter note (model-written, not evidence)\n\n${text}\n`));
    } else {
      assert.doesNotMatch(report, /Reporter note/);
      for (const file of ['events.jsonl', 'omega-checkpoint.json', 'morning-report.md']) {
        assert.ok(!readFileSync(join(runDir, file), 'utf8').includes(text || 'private-body'), file);
      }
    }
  }
});

test('a hung Reporter times out without losing the report or manifest', async t => {
  const runDir = temp(t);
  const report = await runShift({ runDir, minutes: 1, maxSeed: 1, runner: async () => [], model: {
    id: 'hung', supports: ['text'], generate: () => new Promise(() => {}),
  } });
  const events = loadLines(join(runDir, 'events.jsonl')).records;
  assert.match(String(events.find(e => e.action === 'reporter_failed')?.message), /timed out/);
  assert.equal(events.at(-1)?.ts, readManifest(runDir).endedAtUtc);
  assert.match(report, /Counts reconcile/);
  assert.doesNotMatch(report, /Reporter note/);
});

test('elapsed budget stops new work', async t => {
  let time = 0;
  const report = await runShift({ runDir: temp(t), minutes: 1, heartbeatSec: 1, now: () => time += 60_000 });
  assert.match(report, /Attempts run: 0/);
});

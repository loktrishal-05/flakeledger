import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test, { type TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { appendLine, loadLines, verifyChain } from '../src/ledger.ts';
import { main } from '../src/cli.ts';
import { supervise, superviseCommand, type SupervisorOptions } from '../src/supervisor.ts';
import { verifyRun } from '../src/verify-run.ts';

function setup(t: TestContext) {
  const runDir = mkdtempSync(join(tmpdir(), 'supervise-'));
  t.after(() => rmSync(runDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const calls: string[][] = [];
  // Each step is the body of a real child process, so exits, kills and hangs are genuine.
  const run = (steps: string[], options: Partial<SupervisorOptions> = {}) => supervise({ runDir, repoDir: runDir, minutes: 1, baseBackoffMs: 5,
    pollMs: 20, minFreeMb: 0, launch(args) {
      calls.push(args);
      return spawn(process.execPath, ['-e', steps[Math.min(calls.length, steps.length) - 1]!], { stdio: ['ignore', 'ignore', 'pipe'],
        windowsHide: true, detached: process.platform !== 'win32' });
    }, ...options });
  const ledger = () => {
    const { records } = loadLines(join(runDir, 'supervisor/ledger.jsonl'));
    assert.deepEqual(verifyChain(records), { ok: true });
    return records;
  };
  return { runDir, calls, run, ledger };
}

const event = (runDir: string, fields: object) => appendLine(join(runDir, 'events.jsonl'), fields);

test('repeated crashes without progress back off, then stop as a crash loop', async t => {
  const { run, ledger, calls } = setup(t);
  assert.equal(await run(['console.error("boom"); process.exit(1)'], { maxCrashes: 4 }), 'crash_loop');
  const crashed = ledger().filter(e => e.action === 'shift_crashed');
  assert.deepEqual(crashed.map(e => e.backoffMs), [5, 10, 20, 40]);
  assert.match(String(crashed[0]!.stderrTail), /boom/);
  assert.equal(calls.length, 4);
});

test('crashes that still make progress do not count as a loop, but the restart budget holds', async t => {
  const { runDir, run, ledger } = setup(t);
  const append = `require('node:fs').appendFileSync(${JSON.stringify(join(runDir, 'attempts.jsonl'))}, 'x'); process.exit(1)`;
  assert.equal(await run([append], { maxCrashes: 2, maxRestarts: 5 }), 'restart_limit');
  assert.deepEqual(ledger().filter(e => e.action === 'shift_crashed').map(e => e.consecutive), [1, 1, 1, 1, 1]);
});

test('a silent shift is killed as hung and restarted', async t => {
  const { run, ledger } = setup(t);
  assert.equal(await run(['setInterval(() => {}, 1000)'], { hangMs: 200, maxCrashes: 1 }), 'crash_loop');
  const rows = ledger();
  assert.ok(rows.some(e => e.action === 'shift_hung'));
  assert.equal(rows.find(e => e.action === 'shift_crashed')?.reason, 'hang');
});

test('invalid configuration is not retried and a finished run is not restarted', async t => {
  const { runDir, run, calls } = setup(t);
  assert.equal(await run(['process.exit(2)']), 'invalid_run');
  assert.equal(calls.length, 1);
  event(runDir, { action: 'shift_finished', capReached: true });
  assert.equal(await run(['process.exit(9)']), 'complete');
  assert.equal(calls.length, 1);
});

test('a damaged event ledger is never read as a finished run', async t => {
  const { runDir, run, calls } = setup(t);
  const path = join(runDir, 'events.jsonl');
  event(runDir, { action: 'shift_finished', capReached: true });
  writeFileSync(path, `damaged\n${readFileSync(path, 'utf8')}`);
  assert.equal(await run(['process.exit(2)']), 'invalid_run');
  assert.equal(calls.length, 1);
});

test('a locked run waits without spending the crash budget; low memory delays the start', async t => {
  const { runDir, run, ledger, calls } = setup(t);
  let free = 1;
  const stopLater = `setTimeout(() => { require('node:fs').writeFileSync(${JSON.stringify(join(runDir, 'STOP'))}, ''); process.exit(3) }, 50)`;
  const done = run(['process.exit(3)', stopLater], { maxCrashes: 1, minFreeMb: 100, freeMb: () => free, minutes: 0.02 });
  await delay(100);
  assert.equal(calls.length, 0);
  free = 1000;
  assert.equal(await done, 'deadline'); // The memory pause is bounded by the deadline.
  assert.equal(ledger().filter(e => e.action === 'waiting_for_memory').length, 1);

  const other = setup(t);
  const stop = `require('node:fs').writeFileSync(${JSON.stringify(join(other.runDir, 'STOP'))}, ''); process.exit(3)`;
  assert.equal(await other.run(['process.exit(3)', stop], { maxCrashes: 1 }), 'stopped');
  assert.equal(other.ledger().filter(e => e.action === 'shift_crashed').length, 0);
});

test('a restarted supervisor keeps the first deadline and crash count', async t => {
  const { run, ledger } = setup(t);
  await run(['process.exit(1)'], { maxCrashes: 2 });
  assert.equal(await run(['process.exit(1)'], { maxCrashes: 3, minutes: 60 }), 'crash_loop');
  const rows = ledger();
  assert.equal(new Set(rows.filter(e => e.deadline).map(e => e.deadline)).size, 1);
  assert.deepEqual(rows.filter(e => e.action === 'shift_crashed').map(e => e.consecutive), [1, 2, 3]);
  await assert.rejects(run([], { minutes: 0 }), RangeError);
});

test('real shift: SIGKILL mid-hunt, supervisor resumes it, no attempt repeats and the audit passes', { timeout: 120_000 }, async t => {
  const { runDir } = setup(t);
  const bin = resolve('bin/flakeledger.ts');
  let launches = 0;
  const end = await supervise({ runDir, minutes: 2, baseBackoffMs: 50, pollMs: 100, minFreeMb: 0,
    args: ['--max-seed', '2', '--no-fix'],
    launch: args => spawn(process.execPath, [bin, ...args, ...(++launches === 1 ? ['--chaos-kill-at', 'attempt-done', '--chaos-kill-after', '4'] : [])],
      { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true, env: { ...process.env, FLAKELEDGER_ALLOW_ABSOLUTE_RUNDIR: '1' } }) });
  assert.equal(end, 'complete');
  assert.equal(launches, 2);
  const keys = loadLines(join(runDir, 'attempts.jsonl')).records.map(e => e.runKey);
  assert.equal(new Set(keys).size, keys.length);
  assert.ok(keys.length > 4);
  const audit = verifyRun(runDir);
  assert.ok(audit.ok, audit.summary);
  assert.match(readFileSync(join(runDir, 'supervisor/ledger.jsonl'), 'utf8'), /shift_crashed/);
  writeFileSync(join(runDir, 'STOP'), '');
});

test('supervise passes only shift flags on and maps the outcome to an exit code', async t => {
  const { runDir: cwd } = setup(t);
  t.mock.method(console, 'log', () => {});
  let seen: SupervisorOptions | undefined;
  const outcome = (reason: 'complete' | 'crash_loop') => async (options: SupervisorOptions) => { seen = options; return reason; };
  const args = ['--run-dir', 'run', '--minutes', '5', '--max-crashes', '2', '--min-free-mb', '0', '--max-seed', '9', '--no-fix'];
  assert.equal(await superviseCommand(cwd, args, outcome('complete')), 0);
  assert.deepEqual([seen!.runDir, seen!.minutes, seen!.maxCrashes, seen!.minFreeMb, seen!.args], ['run', 5, 2, 0, ['--max-seed', '9', '--no-fix']]);
  assert.equal(await superviseCommand(cwd, args, outcome('crash_loop')), 1);
  for (const bad of [['--minutes', '5'], ['--run-dir', 'run'], ['--run-dir', 'run', '--minutes', '99999'], ['--run-dir', '../out', '--minutes', '5'],
    ['--run-dir', 'run', '--minutes', '5', '--max-crashes', '0'], ['--run-dir', 'run', '--minutes', '5', '--chaos', 'x']]) {
    await assert.rejects(superviseCommand(cwd, bad, async () => assert.fail('started')));
  }
});

test('--detach returns at once and the detached supervisor honours a STOP file', async t => {
  const { runDir: cwd } = setup(t);
  const lines: string[] = [];
  t.mock.method(console, 'log', (line: string) => { lines.push(line); });
  mkdirSync(join(cwd, 'run'));
  writeFileSync(join(cwd, 'run/STOP'), '');
  assert.equal(await superviseCommand(cwd, ['--run-dir', 'run', '--minutes', '1', '--detach']), 0);
  assert.match(lines[0]!, /^Supervisor pid \d+/);
  const pid = Number(lines[0]!.match(/pid (\d+)/)![1]);
  const alive = () => { try { return process.kill(pid, 0); } catch { return false; } };
  for (let i = 0; i < 200 && alive(); i++) await delay(50);
  assert.equal(alive(), false);
  const last = loadLines(join(cwd, 'run/supervisor/ledger.jsonl')).records.at(-1);
  assert.deepEqual([last?.action, last?.reason], ['supervisor_finished', 'stopped']);
});

test('the new commands report bad arguments with exit code 2', async t => {
  const errors = t.mock.method(console, 'error', () => {});
  t.mock.method(console, 'log', () => {});
  assert.equal(await main(['supervise', '--minutes', '1']), 2);
  assert.equal(await main(['repro']), 2);
  assert.equal(errors.mock.callCount(), 2);
  assert.equal(await main(['radar', 'missing-runs']), 0);
});

test('the default launcher finishes a real shift, and a torn event line is neither progress nor completion', { timeout: 120_000 }, async t => {
  const { runDir, run, ledger } = setup(t);
  const before = process.env.FLAKELEDGER_ALLOW_ABSOLUTE_RUNDIR;
  process.env.FLAKELEDGER_ALLOW_ABSOLUTE_RUNDIR = '1';
  t.after(() => { if (before === undefined) delete process.env.FLAKELEDGER_ALLOW_ABSOLUTE_RUNDIR; else process.env.FLAKELEDGER_ALLOW_ABSOLUTE_RUNDIR = before; });
  assert.equal(await supervise({ runDir, minutes: 2, pollMs: 100, minFreeMb: 0, args: ['--max-seed', '1', '--no-fix'] }), 'complete');
  assert.ok(ledger().some(e => e.action === 'shift_exited' && e.code === 0));
  const path = join(runDir, 'events.jsonl');
  writeFileSync(path, readFileSync(path, 'utf8').trimEnd().slice(0, -20));
  // Not complete any more: the supervisor launches again, and a child that adds nothing is a crash loop.
  assert.equal(await run(['process.exit(1)'], { maxCrashes: 2 }), 'crash_loop');
});

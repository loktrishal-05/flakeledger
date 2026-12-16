import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { appendLine, recoverLedger, runKey } from './ledger.ts';
import { loadManifest } from './manifest.ts';
import { buildReport } from './report.ts';
import { ist, readAttempts, readManifest, validateAttempts, writeManifest } from './run-data.ts';
import { acquireLock } from './run-lock.ts';
import { runFile } from './runner.ts';

export { readManifest };

interface ShiftOptions {
  runDir: string;
  resume?: boolean;
  minutes?: number;
  maxSeed?: number;
  chaosKillAfter?: number;
  heartbeatSec?: number;
  now?: () => number;
  runner?: typeof runFile;
}

export async function runShift(options: ShiftOptions) {
  const restart = performance.now();
  const { runDir, minutes, resume, chaosKillAfter } = options;
  if (chaosKillAfter !== undefined && (!Number.isSafeInteger(chaosKillAfter) || chaosKillAfter < 1)) {
    throw new RangeError('--chaos-kill-after requires a positive integer');
  }
  if (!runDir || (!resume && (!minutes || minutes <= 0 || !Number.isFinite(minutes * 60_000)))) {
    throw new RangeError('Invalid shift configuration');
  }
  // Sample before creating .lock so the lock itself cannot dirty the checkout.
  const git = (args: string[]) => promisify(execFile)('git', args, { cwd: import.meta.dirname, timeout: 10_000 });
  const [{ stdout }, status] = await Promise.all([git(['rev-parse', 'HEAD']), git(['status', '--porcelain'])]);
  const lock = acquireLock(runDir);
  try {
    return await runLocked(options, stdout.trim(), Boolean(status.stdout), lock.recovered, restart);
  } finally {
    lock.release();
  }
}

function pullPlug() {
  if (process.platform === 'win32') process.exit(137);
  process.kill(process.pid, 'SIGKILL');
}

async function runLocked(options: ShiftOptions, commit: string, dirty: boolean, recovered: boolean, restart: number) {
  const { runDir, resume, now = () => performance.now(), runner = runFile } = options;
  const previous = resume || existsSync(join(runDir, 'manifest.json')) ? readManifest(runDir) : undefined;
  const defaults = resume ? previous?.config : undefined;
  const minutes = options.minutes ?? defaults?.minutes;
  const maxSeed = options.maxSeed ?? defaults?.maxSeed;
  const heartbeatSec = options.heartbeatSec ?? defaults?.heartbeatSec ?? 120;
  if (!minutes || !Number.isFinite(minutes * 60_000) || minutes <= 0 ||
      !Number.isFinite(heartbeatSec) || heartbeatSec * 1000 < 1 || heartbeatSec * 1000 > 2 ** 31 - 1 ||
      (maxSeed !== undefined && (!Number.isSafeInteger(maxSeed) || maxSeed < 1))) {
    throw new RangeError('Invalid shift configuration');
  }
  if (previous && previous.commit !== commit) throw new Error('Commit changed; start a new run directory');
  const runId = previous?.runId ?? basename(resolve(runDir));
  const config = { minutes, maxSeed, heartbeatSec, timeoutMs: 10_000 };
  const expectedVerdicts = previous?.expectedVerdicts ?? loadManifest().map(({ testId, expectedVerdict }) =>
    ({ testId, expectedVerdict }));
  const files = Map.groupBy(expectedVerdicts, entry => entry.testId.split('#')[0]!);
  // A seeded file has one observed position per test. Index recorded results rather
  // than guessing that position from the manifest before launching the runner.
  const completed = new Map<number, Set<string>>();
  const attemptsPath = join(runDir, 'attempts.jsonl');
  const attempts = resume ? recoverLedger(attemptsPath) : undefined;
  const rows = attempts ? validateAttempts(attempts.records) : readAttempts(runDir);
  for (const row of rows) {
    if (row.commit !== commit) throw new Error('Attempt commit differs from HEAD');
    const ids = completed.get(row.seed) ?? new Set<string>();
    ids.add(row.testId);
    completed.set(row.seed, ids);
  }
  const deadline = now() + minutes * 60_000;
  const startUtc = new Date().toISOString();
  const manifest = previous ?? { runId, startUtc, startIst: ist(startUtc), commit, dirty, expectedVerdicts,
    node: process.version, platform: process.platform, config,
    configHash: createHash('sha256').update(JSON.stringify(config)).digest('hex') };
  writeManifest(runDir, { ...manifest, endedAtUtc: undefined, endedAtIst: undefined });
  function event(action: string, fields = {}, ts = new Date().toISOString()) {
    appendLine(join(runDir, 'events.jsonl'), { ts, runId, role: 'hunter', action, ...fields });
  }
  const events = resume ? recoverLedger(join(runDir, 'events.jsonl')) : undefined;
  if (recovered) event('stale_lock_recovered', {}, startUtc);
  event(previous ? 'resumed' : 'shift_started', { config, dirty }, startUtc);
  let recoveryPending = resume;
  function recordRecovery(hasWork: boolean) {
    if (!recoveryPending || !attempts || !events) return;
    recoveryPending = false;
    const unique = new Map(rows.map(row => [row.runKey, row]));
    // A kill between the two fsyncs leaves a durable result without its work event.
    const done = new Set(events.records.filter(e => e.action === 'attempt_done').map(e => e.runKey));
    for (const [runKey, row] of unique) {
      if (!done.has(runKey)) event('attempt_done', { runKey, outcome: row.outcome, recovered: true });
    }
    event('recovery', {
      lastSeq: attempts.seq, lastHash: attempts.hash,
      lastEventSeq: events.seq, lastEventHash: events.hash,
      droppedTail: attempts.droppedTail || events.droppedTail, completedRunKeys: unique.size,
      restartToFirstAttemptMs: hasWork ? Math.round(performance.now() - restart) : null,
    });
  }
  let appended = 0;
  let stopped = false;
  const stop = () => { stopped = true; };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  const timer = setInterval(() => event('heartbeat'), heartbeatSec * 1000);
  try {
    seeds: for (let seed = 1; seed <= (maxSeed ?? Infinity); seed++) {
      const done = completed.get(seed);
      for (const [file, entries] of files) {
        const remaining = deadline - now();
        if (stopped || remaining <= 0) break seeds;
        if (entries.every(entry => done?.has(entry.testId))) continue;
        const timeoutMs = Math.max(3_000, Math.min(config.timeoutMs, Math.floor(remaining)));
        recordRecovery(true);
        const results = await runner({ file, seed, timeoutMs });
        for (const result of results) {
          // A crash may have persisted only part of a multi-test file.
          if (done?.has(result.testId)) continue;
          const key = runKey(commit, result.testId, seed, result.order);
          const logHash = createHash('sha256').update(result.outputTail).digest('hex');
          appendLine(attemptsPath, { ...result, commit, runKey: key, logHash },
            ++appended === options.chaosKillAfter ? pullPlug : undefined);
          event('attempt_done', { runKey: key, outcome: result.outcome });
        }
      }
    }
    recordRecovery(false);
    const endedAtUtc = new Date().toISOString();
    event(stopped ? 'shift_stopped' : 'shift_finished', {}, endedAtUtc);
    writeManifest(runDir, { ...manifest, endedAtUtc, endedAtIst: ist(endedAtUtc) });
  } finally {
    clearInterval(timer);
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
  }
  return buildReport(runDir);
}

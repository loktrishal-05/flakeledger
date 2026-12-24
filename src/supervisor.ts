import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { freemem } from 'node:os';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { killTree } from './kill-tree.ts';
import { appendLine, recoverLedger, scrub, type LedgerRecord } from './ledger.ts';
import { acquireLock } from './run-lock.ts';
import { readLedger } from './run-data.ts';
import { safePath } from './safe-path.ts';
import { repositoryRoot } from './target.ts';

const idle = new Set(['shift_started', 'resumed', 'recovery', 'heartbeat', 'stale_lock_recovered']);

export interface SupervisorOptions {
  runDir: string;
  minutes: number;
  /** Extra run/resume flags, already validated by the caller. */
  args?: string[];
  repoDir?: string;
  heartbeatSec?: number;
  maxCrashes?: number;
  maxRestarts?: number;
  minFreeMb?: number;
  baseBackoffMs?: number;
  pollMs?: number;
  hangMs?: number;
  freeMb?: () => number;
  launch?: (args: string[]) => ChildProcess;
}

export type SupervisorEnd = 'complete' | 'deadline' | 'stopped' | 'crash_loop' | 'restart_limit' | 'invalid_run';

function launchCli(args: string[]) {
  return spawn(process.execPath, [resolve(import.meta.dirname, '../bin/flakeledger.ts'), ...args], {
    stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true, detached: process.platform !== 'win32',
  });
}

/** Durable work only. A resume that writes nothing but bookkeeping is not progress. */
function progress(runDir: string) {
  const attempts = statSync(safePath(runDir, 'attempts.jsonl'), { throwIfNoEntry: false })?.size ?? 0;
  if (!existsSync(safePath(runDir, 'events.jsonl'))) return attempts;
  try {
    return attempts + readLedger(runDir, 'events').filter(e => !idle.has(String(e.action))).length;
  } catch {
    return attempts; // A torn tail is the shift's to repair on resume.
  }
}

function finished(runDir: string) {
  try {
    return readLedger(runDir, 'events').at(-1)?.capReached === true;
  } catch {
    return false;
  }
}

/** Keeps one shift alive until its deadline. Safe to start again after the supervisor or the host dies. */
export async function supervise(options: SupervisorOptions): Promise<SupervisorEnd> {
  const { runDir, minutes, args = [], maxCrashes = 5, maxRestarts = 50, minFreeMb = 512, baseBackoffMs = 5_000,
    pollMs = 1_000, launch = launchCli, freeMb = () => freemem() / 2 ** 20 } = options;
  if (!(minutes > 0 && minutes <= 10_080)) throw new RangeError('--minutes must be between 0 and 10080');
  // Three missed heartbeats, and never less than the longest Fixer call plus its cleanup.
  const hangMs = options.hangMs ?? Math.max(3 * (options.heartbeatSec ?? 300), 900) * 1000;
  const dir = safePath(runDir, 'supervisor');
  const lock = await acquireLock(dir);
  let child: ChildProcess | undefined;
  let stopping = false;
  // Ctrl+C already reaches the child through its console. Forward only what the platform can deliver gracefully.
  const stop = () => {
    stopping = true;
    if (process.platform !== 'win32') child?.kill('SIGTERM');
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  try {
    const path = safePath(dir, 'ledger.jsonl');
    const history = recoverLedger(path).records;
    const record = (action: string, fields = {}) => appendLine(path, { ts: new Date().toISOString(), action, ...fields });
    const first = history.find(e => e.action === 'supervisor_started');
    const deadline = first ? Date.parse(String(first.deadline)) : Date.now() + minutes * 60_000;
    record(first ? 'supervisor_resumed' : 'supervisor_started', { pid: process.pid, deadline: new Date(deadline).toISOString() });
    const last = (action: string) => history.findLast((e: LedgerRecord) => e.action === action);
    let crashes = Number(last('shift_crashed')?.consecutive ?? 0);
    let restarts = history.filter(e => e.action === 'shift_crashed').length;
    let huntOnly = Boolean(last('shift_exited'));
    let waiting = false;
    const end = (reason: SupervisorEnd) => { record('supervisor_finished', { reason, restarts }); return reason; };
    const stopped = () => stopping || ['STOP', '.flakeledger/STOP'].some(file => existsSync(resolve(options.repoDir ?? '.', file))) ||
      existsSync(resolve('STOP')) || existsSync(safePath(runDir, 'STOP'));
    const pause = async (ms: number) => {
      const until = Math.min(Date.now() + ms, deadline);
      while (Date.now() < until && !stopped()) await delay(Math.min(pollMs, Math.max(1, until - Date.now())));
    };
    while (true) {
      if (stopped()) return end('stopped');
      if (finished(runDir)) return end('complete');
      if (Date.now() >= deadline) return end('deadline');
      // Starting into exhausted memory is how the next kill happens.
      if (freeMb() < minFreeMb) {
        if (!waiting) record('waiting_for_memory', { freeMb: Math.round(freeMb()), minFreeMb });
        waiting = true;
        await pause(30_000);
        continue;
      }
      waiting = false;
      const command = existsSync(safePath(runDir, 'manifest.json')) ? 'resume' : 'run';
      const before = progress(runDir);
      const started = Date.now();
      child = launch([command, '--run-dir', runDir, '--minutes', String((deadline - started) / 60_000), ...args,
        ...(huntOnly && !args.includes('--no-fix') ? ['--no-fix'] : [])]);
      const running = child;
      let tail = '';
      running.stderr?.on('data', (chunk: Buffer) => { tail = (tail + chunk.toString('utf8')).slice(-2048); });
      const exit = new Promise<{ code: number | null; signal: string | null }>(done => {
        running.once('error', () => done({ code: null, signal: null }));
        running.once('close', (code, signal) => done({ code, signal }));
      });
      record('shift_spawned', { command, pid: running.pid });
      let hung = false;
      let result: Awaited<typeof exit> | undefined;
      while (!(result = await Promise.race([exit, delay(pollMs).then(() => undefined)]))) {
        const beat = statSync(safePath(runDir, 'events.jsonl'), { throwIfNoEntry: false })?.mtimeMs ?? 0;
        if (!hung && Date.now() - Math.max(beat, started) > hangMs) {
          hung = true;
          record('shift_hung', { pid: running.pid, silentMs: Math.round(Date.now() - Math.max(beat, started)) });
          killTree(running, 5_000);
        }
      }
      child = undefined;
      const { code, signal } = result;
      if (code === 0 && !hung) {
        record('shift_exited', { code });
        // Finished early with time left: keep hunting, as the overnight scripts do.
        if (progress(runDir) === before) await pause(baseBackoffMs);
        huntOnly = true;
        crashes = 0;
        continue;
      }
      if (code === 3) {
        // Another live shift owns the run, for example one that outlived a killed supervisor.
        record('shift_locked', { code });
        await pause(Math.max(baseBackoffMs, 1));
        continue;
      }
      if (stopped()) return end('stopped');
      restarts++;
      crashes = progress(runDir) > before ? 1 : crashes + 1;
      const backoffMs = Math.min(baseBackoffMs * 2 ** (crashes - 1), 300_000);
      record('shift_crashed', { code, signal, reason: hung ? 'hang' : 'exit', consecutive: crashes, backoffMs, stderrTail: scrub(tail) });
      if (code === 2) return end('invalid_run'); // Bad flags or a changed target cannot be fixed by retrying.
      if (crashes >= maxCrashes) return end('crash_loop');
      if (restarts >= maxRestarts) return end('restart_limit');
      await pause(backoffMs);
    }
  } finally {
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
    lock.release();
  }
}

const text = { type: 'string' } as const;
const flag = { type: 'boolean' } as const;
// Chaos and per-command flags stay out: a supervised shift must not be told to kill itself on every restart.
const passThrough = { 'max-seed': text, 'slice-seeds': text, 'max-tirion-calls': text, 'fix-timeout-sec': text, 'heartbeat-sec': text,
  sandbox: text, confidence: text, 'detect-rate': text, 'max-fresh-runs': text, 'memory-dir': text, repo: text,
  'no-fix': flag, publish: flag, 'no-publish': flag, 'allow-dirty': flag };

export async function superviseCommand(cwd: string, argv: string[], run = supervise) {
  const { values } = parseArgs({ args: argv, options: { ...passThrough, 'run-dir': text, minutes: text, detach: flag,
    'max-crashes': text, 'min-free-mb': text } });
  const { 'run-dir': input, minutes, detach, 'max-crashes': crashes, 'min-free-mb': free, ...rest } = values;
  if (!input || /[\x00-\x1f]/.test(input)) throw new RangeError('Missing or invalid --run-dir');
  safePath(cwd, input);
  const whole = (value: string | undefined, name: string, min: number) => {
    if (value === undefined) return undefined;
    if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) < min) throw new RangeError(`Invalid ${name}`);
    return Number(value);
  };
  const options = { runDir: input, minutes: Number(minutes), maxCrashes: whole(crashes, '--max-crashes', 1), minFreeMb: whole(free, '--min-free-mb', 0),
    heartbeatSec: whole(rest['heartbeat-sec'], '--heartbeat-sec', 1), repoDir: rest.repo === undefined ? undefined : repositoryRoot(rest.repo),
    args: Object.entries(rest).flatMap(([key, value]) => value === true ? [`--${key}`] : [`--${key}`, String(value)]) };
  if (!(options.minutes > 0 && options.minutes <= 10_080)) throw new RangeError('--minutes must be between 0 and 10080');
  if (detach) {
    // A separate process group outlives the terminal or agent that started it, the way the official run was lost.
    const child = spawn(process.execPath, [resolve(import.meta.dirname, '../bin/flakeledger.ts'), 'supervise',
      ...argv.filter(arg => arg !== '--detach')], { cwd, detached: true, stdio: 'ignore', windowsHide: true });
    await new Promise((done, fail) => { child.once('spawn', done); child.once('error', fail); });
    child.unref();
    console.log(`Supervisor pid ${child.pid}. Follow it with: flakeledger watch ${input}\nStop it by creating ${input}/STOP`);
    return 0;
  }
  const reason = await run(options);
  console.log(`Supervisor finished: ${reason}`);
  return ['complete', 'deadline', 'stopped'].includes(reason) ? 0 : 1;
}

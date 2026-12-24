import { git } from './fixer.ts';
import { checkOrigin, pushOrigin } from './remote.ts';
import { loadTarget, repositoryRoot } from './target.ts';
import { isDeepStrictEqual } from 'node:util';
import { createHash } from 'node:crypto';
import type { PublicationOptions } from './publisher.ts';
import { existsSync } from 'node:fs';
import { basename, relative, resolve, sep } from 'node:path';
import { safePath } from './safe-path.ts';
import { chaosHook } from './chaos.ts';
import { callBudget } from './budget.ts';
import { checkPolicy, type ReplayPolicy } from './evidence.ts';
import { appendLine, recoverLedger, runKey } from './ledger.ts';
import { loadManifest } from './manifest.ts';
import { awaitingFix, fixerBudgetSec, minimumFixSec } from './omega/fix-batch.ts';
import { reconcilePatterns } from './omega/verify-batch.ts';
import { runWorkflowSlice } from './omega/shift-workflow.ts';
import { buildReport } from './report.ts';
import { ist, readManifest, validateAttempts, writeManifest } from './run-data.ts';
import { acquireLock } from './run-lock.ts';
import { runFile } from './runner.ts';
import { repairable } from './frameworks.ts';
import { requireSandbox } from './sandbox.ts';

export { readManifest };

interface ShiftOptions extends PublicationOptions, ReplayPolicy {
  memoryDir?: string;
  runDir: string;
  resume?: boolean;
  noFix?: boolean;
  allowDirty?: boolean;
  repoDir?: string;
  target?: boolean;
  /** Docker image for every test run. A resumed shift keeps the recorded one. */
  sandbox?: string;
  model?: string | import('@future-agi/omega-core').ModelProvider;
  minutes?: number;
  maxSeed?: number;
  sliceSeeds?: number;
  chaosKillAt?: string;
  chaosKillAfter?: number;
  heartbeatSec?: number;
  lockRefreshMs?: number;
  fixTimeoutSec?: number;
  maxTirionCalls?: number;
  now?: () => number;
  runner?: typeof runFile;
}

async function checkoutState(repoDir: string, outputDir?: string) {
  const [head, status] = await Promise.all([git(repoDir, 'rev-parse', 'HEAD'),
    git(repoDir, 'status', '--porcelain', '-z', '--untracked-files=all', '--no-renames')]);
  // Ignore only untracked run artifacts, never edits to tracked files.
  const output = outputDir && relative(repoDir, outputDir).split(sep).join('/');
  const dirty = status.split('\0').some(row => row && !(output && row.startsWith(`?? ${output}/`)));
  return { commit: head.trim(), dirty };
}

export async function runShift(options: ShiftOptions) {
  const restart = performance.now();
  const { runDir, minutes, resume } = options;
  const chaos = chaosHook(options.chaosKillAt, options.chaosKillAfter);
  if (!runDir || (!resume && (!minutes || minutes <= 0 || !Number.isFinite(minutes * 60_000)))) {
    throw new RangeError('Invalid shift configuration');
  }
  // Sample before creating .lock so the lock itself cannot dirty the checkout.
  const repoDir = options.repoDir === undefined ? resolve(import.meta.dirname, '..') : repositoryRoot(options.repoDir);
  // Programmatic fixture tests can also supply a separate checkout of this repo.
  const target = options.target ?? Boolean(options.repoDir && (existsSync(safePath(repoDir, 'flakeledger.json')) ||
    !existsSync(safePath(repoDir, 'fixture/MANIFEST.json'))));
  const inventory = target ? loadTarget(repoDir) : undefined;
  const [state, remote] = await Promise.all([checkoutState(repoDir, target && resume ? runDir : undefined), pushOrigin(repoDir)]);
  const lock = await acquireLock(runDir, { resume: Boolean(resume), refreshMs: options.lockRefreshMs });
  try {
    if (!resume && ['manifest.json', 'attempts.jsonl', 'events.jsonl', 'effects.jsonl', 'receipts.jsonl'].some(file => existsSync(safePath(runDir, file)))) {
      throw new RangeError('Run directory already contains run data; use resume');
    }
    return await runLocked({ ...options, repoDir }, { ...state, ...remote, inventory },
      lock.recovered, restart, chaos);
  } finally {
    lock.release();
  }
}

interface Checkout {
  commit: string;
  dirty: boolean;
  origin: string | null;
  originFingerprint: string | null;
  inventory?: ReturnType<typeof loadTarget>;
}

async function runLocked(options: ShiftOptions & { repoDir: string }, checkout: Checkout, recovered: boolean,
    restart: number, chaos: ReturnType<typeof chaosHook>) {
  const { commit, dirty, origin, originFingerprint, inventory } = checkout;
  const { runDir, resume, now = () => performance.now(), runner = runFile } = options;
  const previous = resume ? readManifest(runDir) : undefined;
  const defaults = previous?.config;
  const minutes = options.minutes ?? defaults?.minutes;
  const maxSeed = options.maxSeed ?? defaults?.maxSeed;
  const sliceSeeds = options.sliceSeeds ?? defaults?.sliceSeeds ?? 20;
  const heartbeatSec = options.heartbeatSec ?? defaults?.heartbeatSec ?? 300;
  const fixTimeoutSec = options.fixTimeoutSec ?? defaults?.fixTimeoutSec ?? fixerBudgetSec;
  if (!Number.isSafeInteger(fixTimeoutSec) || fixTimeoutSec < minimumFixSec || fixTimeoutSec > 2_147_482) {
    throw new RangeError('Invalid --fix-timeout-sec: expected 60 to 2147482 whole seconds');
  }
  const maxTirionCalls = options.maxTirionCalls ?? defaults?.maxTirionCalls ?? 12;
  if (!minutes || !Number.isFinite(minutes * 60_000) || minutes <= 0 ||
      !Number.isSafeInteger(maxTirionCalls) || maxTirionCalls < 0 ||
      !Number.isSafeInteger(sliceSeeds) || sliceSeeds < 1 ||
      !Number.isFinite(heartbeatSec) || heartbeatSec * 1000 < 1 || heartbeatSec * 1000 > 2 ** 31 - 1 ||
      (maxSeed !== undefined && (!Number.isSafeInteger(maxSeed) || maxSeed < 1))) {
    throw new RangeError('Invalid shift configuration');
  }
  const replay = { confidence: options.confidence ?? defaults?.confidence, detectRate: options.detectRate ?? defaults?.detectRate,
    maxFreshRuns: options.maxFreshRuns ?? defaults?.maxFreshRuns };
  checkPolicy(replay);
  const sandbox = options.sandbox ?? defaults?.sandbox;
  if (previous && sandbox !== defaults?.sandbox) throw new RangeError('A resumed shift cannot change its sandbox');
  if (sandbox) requireSandbox(sandbox);
  const runId = previous?.runId ?? basename(resolve(runDir));
  const events = resume ? recoverLedger(safePath(runDir, 'events.jsonl')) : undefined;
  function checkTarget(state: { commit: string; dirty: boolean }) {
    if (state.commit !== commit || state.dirty !== dirty) {
      event('target_changed');
      throw new Error('Target changed; start a new run directory');
    }
  }
  if (previous && (previous.target || previous.originFingerprint !== undefined)) {
    checkOrigin(runDir, runId, previous.originFingerprint, originFingerprint);
  }
  if (previous?.target) checkTarget(previous);
  if (previous && previous.commit !== commit) throw new Error('Commit changed; start a new run directory');
  const config = { minutes, maxSeed, sliceSeeds, heartbeatSec, fixTimeoutSec, maxTirionCalls, timeoutMs: inventory?.timeoutMs ?? 10_000, ...replay, sandbox };
  if (previous && (Boolean(previous.target) !== Boolean(inventory) || (inventory &&
      (previous.sonarProjectKey !== inventory.sonarProjectKey ||
       !isDeepStrictEqual(previous.expectedVerdicts, inventory.entries))))) {
    event('target_changed');
    throw new Error('Target changed; start a new run directory');
  }
  if (inventory && dirty && !options.allowDirty) throw new Error('Target working tree is dirty; use --allow-dirty to proceed');
  const expectedVerdicts = previous?.expectedVerdicts ?? inventory?.entries ?? loadManifest().map(({ testId, expectedVerdict }) =>
    ({ testId, expectedVerdict }));
  const files = Map.groupBy(expectedVerdicts, entry => entry.testId.split('#')[0]!);
  // A seeded file has one observed position per test. Index recorded results rather
  // than guessing that position from the manifest before launching the runner.
  const completed = new Map<number, Set<string>>();
  const attemptsPath = safePath(runDir, 'attempts.jsonl');
  const attempts = resume ? recoverLedger(attemptsPath) : undefined;
  const rows = attempts ? validateAttempts(attempts.records) : [];
  for (const row of rows) {
    if (row.commit !== commit) throw new Error('Attempt commit differs from HEAD');
    const ids = completed.get(row.seed) ?? new Set<string>();
    ids.add(row.testId);
    completed.set(row.seed, ids);
  }
  const deadline = now() + minutes * 60_000;
  const startUtc = new Date().toISOString();
  const manifest = previous ?? { runId, startUtc, startIst: ist(startUtc), commit, dirty, origin, originFingerprint, expectedVerdicts,
    target: Boolean(inventory), sonarProjectKey: inventory?.sonarProjectKey, framework: inventory && inventory.framework !== 'node' ? inventory.framework : undefined,
    node: process.version, platform: process.platform, config,
    configHash: createHash('sha256').update(JSON.stringify(config)).digest('hex') };
  writeManifest(runDir, { ...manifest, endedAtUtc: undefined, endedAtIst: undefined });
  function event(action: string, fields = {}, ts = new Date().toISOString()) {
    appendLine(safePath(runDir, 'events.jsonl'), { ts, runId, role: 'hunter', action, ...fields });
  }
  if (recovered) event('stale_lock_recovered', {}, startUtc);
  event(previous ? 'resumed' : 'shift_started', { config, dirty }, startUtc);
  if (events) await reconcilePatterns(options, events.records);
  let recoveryPending = resume;
  function recordRecovery(hasWork: boolean) {
    if (!recoveryPending || !attempts || !events) return;
    recoveryPending = false;
    const unique = new Map(rows.map(row => [row.runKey, row]));
    // A kill between the two fsyncs leaves a durable result without its work event.
    const done = new Set(events.records.filter(e => e.action === 'attempt_done').map(e => e.runKey));
    for (const [runKey, row] of unique) {
      if (!done.has(runKey)) event('attempt_done', { runKey, outcome: row.outcome, reconciled: true });
    }
    event('recovery', {
      lastSeq: attempts.seq, lastHash: attempts.hash,
      lastEventSeq: events.seq, lastEventHash: events.hash,
      droppedTail: attempts.droppedTail || events.droppedTail, completedRunKeys: unique.size,
      restartToFirstAttemptMs: hasWork ? Math.round(performance.now() - restart) : null,
    });
  }
  const budget = callBudget(events?.records ?? [], maxTirionCalls, event);
  const { repoDir } = options;
  let fileStop = false;
  function stopRequested() {
    fileStop ||= existsSync(resolve(runDir, 'STOP')) || existsSync('STOP') || existsSync(resolve(repoDir, '.flakeledger', 'STOP'));
    return stopped || fileStop;
  }
  let stopped = false;
  const controller = new AbortController();
  const stop = () => { stopped = true; controller.abort(); };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  const timer = setInterval(() => event('heartbeat'), heartbeatSec * 1000);
  let nextSeed = 1;
  while (completed.has(nextSeed) && expectedVerdicts.every(entry => completed.get(nextSeed)!.has(entry.testId))) nextSeed++;
  const noFix = options.noFix || Boolean(inventory && !repairable(inventory.framework));
  if (noFix && !options.noFix) event('repair_unsupported', { framework: inventory!.framework, reason: 'Guards cannot check patches in this language' });
  const pending = () => !noFix && budget.available() && awaitingFix(runDir);
  const minimumFixMs = minimumFixSec * 1000;
  async function runAttempts(firstSeed: number, limit?: number) {
    // A resumed shift can already have work for the Fixer. Leave the cursor
    // untouched so a fix-only pass cannot skip an unfinished Hunter seed.
    if (nextSeed > (limit ?? Infinity) || (deadline - now() < (fixTimeoutSec + 60) * 1000 && pending())) {
      recordRecovery(false);
      return;
    }
    seeds: for (let seed = Math.max(firstSeed, nextSeed); seed <= (limit ?? Infinity); seed++) {
      const done = completed.get(seed) ?? new Set<string>();
      completed.set(seed, done);
      for (const [file, entries] of files) {
        const remaining = deadline - now();
        if (stopRequested() || remaining <= 0) break seeds;
        if (entries.every(entry => done.has(entry.testId))) continue;
        const timeoutMs = Math.max(3_000, Math.min(config.timeoutMs, Math.floor(remaining)));
        recordRecovery(true);
        const results = await runner({ file, seed, timeoutMs, worktree: repoDir, target: Boolean(inventory), framework: inventory?.framework, sandbox });
        for (const result of results) {
          // A crash may have persisted only part of a multi-test file.
          if (done.has(result.testId)) continue;
          const key = runKey(commit, result.testId, seed, result.order);
          const logHash = createHash('sha256').update(result.outputTail).digest('hex');
          appendLine(attemptsPath, { ...result, commit, runKey: key, logHash },
            () => chaos('attempt-appended'));
          done.add(result.testId);
          event('attempt_done', { runKey: key, outcome: result.outcome });
          chaos('attempt-done');
        }
      }
      nextSeed = seed + 1;
      // Yield early on short shifts before another seed consumes the minimum invocation window.
      const left = deadline - now();
      if (left >= minimumFixMs && left < minimumFixMs + files.size * config.timeoutMs && pending()) break;
    }
    recordRecovery(false);
  }
  try {
    const publisher = { publish: options.publish, gitRemote: options.gitRemote, sonarFetch: options.sonarFetch, suspended: false };
    const slice = { runDir, publisher, chaos, model: options.model ?? 'echo', event,
      fixer: { repoDir, inventory, replay, sandbox, memoryDir: options.memoryDir, fixTimeoutSec, noFix,
        budget, stopRequested, signal: controller.signal, remainingMs: () => deadline - now(), onReady: () => chaos('fix-started') },
      attempts: runAttempts, afterCheckpoint: () => chaos('omega-checkpoint') };
    const end = maxSeed ?? Number.MAX_SAFE_INTEGER;
    let history = events?.records;
    while (!stopRequested()) {
      if (inventory) checkTarget(await checkoutState(repoDir, runDir));
      const limit = Math.min(end, nextSeed + sliceSeeds - 1);
      await runWorkflowSlice({ ...slice, firstSeed: nextSeed, maxSeed: limit, history });
      history = undefined; // Only the first workflow can resume an existing checkpoint.
      const left = deadline - now();
      if (stopped || nextSeed > end || left <= 0 || (left < minimumFixMs && pending())) break;
    }
    recordRecovery(false); // Omega may have skipped the completed attempts node.
    const endedAtUtc = new Date().toISOString();
    // Supervisors stop on capReached; a shift that ended early for a pending fix must be resumed.
    event(stopRequested() ? 'shift_stopped' : 'shift_finished', {
      ...(fileStop ? { reason: 'stop_file' } : {}), ...(maxSeed === undefined ? {} : { capReached: nextSeed > maxSeed }),
    }, endedAtUtc);
    writeManifest(runDir, { ...manifest, endedAtUtc, endedAtIst: ist(endedAtUtc) });
  } finally {
    clearInterval(timer);
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
  }
  // Refresh the workflow's snapshot with the terminal event and final active
  // time, including when resume skipped an already completed report node.
  return buildReport(runDir);
}

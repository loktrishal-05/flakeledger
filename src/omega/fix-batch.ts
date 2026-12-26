import { createHash, randomUUID } from 'node:crypto';
import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { classify } from '../classify.ts';
import { cleanupWorktree, proposeFix, scratch, type FixAttempt, type Invocation } from '../fixer.ts';
import { checkPatch } from '../guards.ts';
import { redactedJson, scrub, type LedgerRecord } from '../ledger.ts';
import { safePath } from '../safe-path.ts';
import type { loadTarget } from '../target.ts';
import type { SonarIssue } from '../sonar.ts';
import { loadManifest } from '../manifest.ts';
import { readAttempts, readLedger } from '../run-data.ts';
import { verifierTarget } from './crew.ts';

export interface FixControls {
  memoryDir?: string;
  repoDir: string;
  inventory?: ReturnType<typeof loadTarget>;
  remainingMs(): number;
  signal: AbortSignal;
  onReady(): void;
  noFix?: boolean;
  fixTimeoutSec?: number;
  replay?: import('../evidence.ts').ReplayPolicy;
  sandbox?: string;
  stopRequested?: () => boolean;
  budget?: ReturnType<typeof import('../budget.ts').callBudget>;
}

type Event = (action: string, fields: object) => void;
const unknownSession = { sessionId: null, subagentSessionId: null, usage: null };

function interrupted(attempt: number) {
  return { state: 'INTERRUPTED', finalState: attempt >= 3 ? 'NEEDS_REVIEW' : 'INTERRUPTED' };
}

export function rejection(result: FixAttempt) {
  if (result.changedFiles.some(file => !result.allowedFiles.includes(file))) return ['outside-allowed-files'];
  if (redactedJson({ diff: result.diff }) !== JSON.stringify({ diff: result.diff })) return ['sensitive-diff'];
  return [...new Set(checkPatch(result).violations.map(v => v.rule))];
}

export function latest(history: LedgerRecord[], includeVerification = true) {
  return new Map(history.filter(e => ['fix_started', 'fix_finished', 'candidate_missing'].includes(String(e.action)) ||
    (includeVerification && (e.action === 'verification_finished' || e.action === 'sonar_repair_requested')))
    .map(e => [String(e.testId), e]));
}

export function retryGuard(attempt: number, rule: string, previous?: string) {
  return verifierTarget(true, attempt) === 'fixer' && previous !== rule;
}

export function retryableExit(status: string, exitCode: number) {
  return status === 'no_change' || exitCode === 143 || exitCode === 75;
}

export function retryEvidence(previous: FixAttempt | LedgerRecord) {
  if (previous.status !== 'no_change') return `Tirion exited ${previous.exitCode}`;
  const message = scrub(String(previous.finalText ?? '')).slice(0, 500);
  return `the previous attempt made no file changes; its final message was: ${message}. You must edit files this time.`;
}

const signInRequired = /refresh_token_invalidated|sign[ -]in again/i;
export const fixerBudgetSec = 600;
export const minimumFixSec = 60;
// Time left for the Verifier per patch that still waits for replay.
export const replayReserveSec = 120;

function eligible(last?: LedgerRecord) {
  return !last || (Number(last.attempt) < 3 && ['REJECTED_BY_GUARD', 'REPLAY_FAILED', 'INTERRUPTED', 'RETRY', 'SONAR_REPAIR'].includes(String(last.state)));
}

export function awaitingFix(runDir: string) {
  const history = latest(readLedger(runDir, 'events'));
  return classify(readAttempts(runDir)).some(({ testId, verdict }) =>
    verdict === 'intermittent' && eligible(history.get(testId)));
}

function saveCandidate(dir: string, hash: string, diff: string) {
  mkdirSync(dir, { recursive: true });
  const tmp = join(dir, `${hash}.${randomUUID()}.tmp`);
  try {
    writeFileSync(tmp, diff, { flag: 'wx', mode: 0o600, flush: true });
    renameSync(tmp, join(dir, `${hash}.patch`));
  } finally {
    rmSync(tmp, { force: true });
  }
  try {
    const fd = openSync(dir, 'r');
    try { fsyncSync(fd); } finally { closeSync(fd); }
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (process.platform !== 'win32' || (code !== 'EPERM' && code !== 'EISDIR')) throw error;
  }
}

function validCandidate(repoDir: string, hash: unknown) {
  if (typeof hash !== 'string' || !/^[a-f0-9]{64}$/.test(hash)) return false;
  try {
    const patch = readFileSync(safePath(repoDir, `.flakeledger/candidates/${hash}.patch`));
    return createHash('sha256').update(patch).digest('hex') === hash;
  } catch {
    return false;
  }
}

// Reconcile even if the saved Omega checkpoint is already past the Fixer node.
export async function recoverFixes(runDir: string, repoDir: string, history: LedgerRecord[], event: Event) {
  const valid = new Set<string>();
  for (const [testId, last] of latest(history, false)) {
    const attempt = Number(last.attempt);
    const fields = { testId, role: 'fixer', attempt };
    if (last.action === 'fix_started') {
      const target = scratch(repoDir, testId, attempt, resolve(runDir));
      await cleanupWorktree(repoDir, target);
      event('fix_finished', { ...fields, ...unknownSession, branch: target.branch, ...interrupted(attempt) });
    } else if (last.state === 'PATCHED') {
      if (validCandidate(repoDir, last.diffHash)) valid.add(String(last.diffHash));
      else event('candidate_missing', { ...fields, diffHash: last.diffHash, state: 'NEEDS_REVIEW' });
    }
  }
  return valid;
}

export function repairTask(testId: string, baseCommit: string, inventory?: FixControls['inventory']) {
  if (inventory) {
    if (!inventory.entries.some(entry => entry.testId === testId)) throw new Error('Unknown target test');
    const { framework, timeoutMs } = inventory;
    return { testId, file: testId, hypothesis: 'unknown', baseCommit, framework, timeoutMs };
  }
  const entry = loadManifest().find(item => item.testId === testId);
  if (!entry) throw new Error('Unknown fixture for repair');
  const file = testId.split('#')[0]!;
  const module = file.startsWith('fixture/stable/') ? 'fixture/stable/shipping.ts' : file.replace('.test.ts', '.ts');
  return { testId, file, module, hypothesis: entry.class, baseCommit };
}

export async function fixBatch(runDir: string, event: Event, controls: FixControls, only?: string) {
  const { repoDir, signal, remainingMs, onReady } = controls;
  const rows = [...new Map(readAttempts(runDir).map(row => [row.runKey, row])).values()];
  const events = readLedger(runDir, 'events');
  const history = latest(events);
  const candidates: string[] = [];
  const results = classify(rows);
  let waiting = results.filter(({ testId, verdict }) => verdict === 'intermittent' &&
    ['PATCHED', 'VERIFY_INTERRUPTED'].includes(String(history.get(testId)?.state))).length;
  for (const { testId, verdict, passingSeeds } of results) {
    if (verdict !== 'intermittent' || (only && only !== testId)) continue;
    const last = history.get(testId);
    if (last?.state === 'PATCHED') candidates.push(String(last.diffHash));
    if (!eligible(last)) continue;
    const task = repairTask(testId, rows[0]!.commit, controls.inventory);
    // Guard and replay retries must still descend from the published head.
    const repair = events.findLast(e => e.testId === testId && e.action === 'sonar_repair_requested');
    const startCommit = repair && String(repair.candidateSha);
    const sonarIssues = (repair?.sonarIssues as SonarIssue[] | undefined)?.map(issue =>
      `${issue.file}:${issue.line ?? '?'} ${issue.rule} ${issue.severity} ${issue.message}`.replaceAll(/[\r\n]+/g, ' ')).join('\n');
    const failingSeeds = rows.filter(row => row.testId === testId && row.outcome === 'fail')
      .map(({ seed, outputTail }) => ({ seed, outputTail }));
    let guardRule = typeof last?.guardRule === 'string' ? last.guardRule : undefined;
    let failure = last?.state === 'SONAR_REPAIR' ? undefined : last?.state === 'RETRY' ? retryEvidence(last) : String(last?.replayTail ?? last?.state);
    for (let attempt = Number(last?.attempt ?? 0) + 1; attempt <= 3; attempt++) {
      if (controls.stopRequested?.() || controls.budget?.available() === false) break;
      const reserveSec = waiting * replayReserveSec;
      if (signal.aborted || remainingMs() < (minimumFixSec + reserveSec) * 1000) break;
      if (attempt > 1 && !guardRule) {
        try {
          await delay(500 * (attempt - 1), undefined, { signal });
        } catch (error) {
          if (signal.aborted) break;
          throw error;
        }
      }
      const available = Math.floor(remainingMs() / 1000) - reserveSec;
      // Also leave replay time for the patch this call may produce, but never less than a minimum fix.
      const timeoutSec = Math.min(controls.fixTimeoutSec ?? fixerBudgetSec, available,
        Math.max(minimumFixSec, available - replayReserveSec));
      if (controls.stopRequested?.() || signal.aborted || timeoutSec < minimumFixSec) break;
      const runId = resolve(runDir);
      const { branch } = scratch(repoDir, testId, attempt, runId);
      const fields = { role: 'fixer', testId, attempt, branch };
      if (guardRule || last?.replayTail) event('handoff', { ...fields, role: 'verifier', from: 'verifier', to: 'fixer', guardRule, replayTail: last?.replayTail });
      const started = performance.now();
      const debit = controls.budget?.hold({ ...fields, timeoutSec });
      event('fix_started', { ...fields, state: 'PATCHING', timeoutSec });
      let invocation: Invocation | undefined;
      let result: FixAttempt;
      try {
        result = await proposeFix({ repoDir, runId, task, startCommit, attempt, timeoutSec, remainingMs, signal,
          memoryDir: controls.memoryDir,
          onPatterns: ids => event('memory_offered', { role: 'fixer', testId, attempt, ids }),
          onReady() {
            if (controls.stopRequested?.()) throw new Error('Shift stopped');
            onReady();
          },
          onInvocation: ({ noInstructions, ...info }) => { invocation = info; }, evidence: { passingSeeds, failingSeeds,
            previous: sonarIssues ? { sonarIssues, guardRule, replayTail: guardRule ? undefined : failure }
              : guardRule ? { guardRule } : attempt > 1 && failure ? { replayTail: failure } : undefined } });
      } catch (error) {
        const cause = String((error as { stderr?: unknown }).stderr || (error as Error).message).trim().slice(-600);
        const terminal = signal.aborted || controls.stopRequested?.() ? interrupted(attempt) : { state: 'ERROR', error: `Fixer execution failed: ${cause}` };
        event('fix_finished', { ...fields, ...unknownSession, ...invocation, ...terminal });
        break;
      } finally {
        debit?.();
      }
      const { exitCode, status, diffHash } = result;
      const suspect = exitCode === 0 && !result.diff && result.noInstructions;
      const details = { ...fields, ...unknownSession, ...invocation, status, diffHash,
        ...(suspect && { promptDelivery: 'suspect' }), durationMs: Math.round(performance.now() - started) };
      if (signal.aborted) {
        event('fix_finished', { ...details, ...interrupted(attempt) });
        break;
      }
      if (retryableExit(status, exitCode)) {
        event('fix_finished', { ...details, state: attempt < 3 ? 'RETRY' : 'NEEDS_REVIEW' });
        guardRule = undefined;
        failure = retryEvidence(result);
        continue;
      }
      if (status === 'failed' && signInRequired.test(invocation?.stderrTail ?? '')) {
        // Every further call would fail the same way. Keep the test eligible for a resume after sign-in.
        event('fix_finished', { ...details, ...interrupted(attempt), reason: 'sign_in_required' });
        controls.budget?.suspend();
        break;
      }
      if (status !== 'ok' && status !== 'incomplete') {
        event('fix_finished', { ...details, state: 'ERROR' });
        break;
      }
      const rulesHit = rejection(result);
      const rule = rulesHit[0];
      if (!rule) {
        const dir = safePath(repoDir, '.flakeledger/candidates');
        saveCandidate(dir, diffHash, result.diff);
        candidates.push(diffHash);
        waiting++;
        event('fix_finished', { ...details, state: 'PATCHED', parentSha: startCommit });
        break;
      }
      event('handoff', { ...fields, from: 'fixer', to: 'verifier', diffHash });
      const retry = retryGuard(attempt, rule, guardRule);
      event('fix_finished', { ...details, role: 'verifier', verdict: 'REJECTED_BY_GUARD', rulesHit, guardRule: rule,
        state: retry ? 'REJECTED_BY_GUARD' : 'NEEDS_REVIEW' });
      if (!retry) break;
      guardRule = rule;
    }
  }
  return { candidates };
}

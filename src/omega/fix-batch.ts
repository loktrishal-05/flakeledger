import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { classify } from '../classify.ts';
import { cleanupWorktree, proposeFix, scratch, type FixAttempt, type Invocation } from '../fixer.ts';
import { checkPatch } from '../guards.ts';
import { redactedJson, type LedgerRecord } from '../ledger.ts';
import { loadManifest } from '../manifest.ts';
import { readAttempts, readLedger } from '../run-data.ts';
import { verifierTarget } from './crew.ts';

export interface FixControls {
  repoDir: string;
  remainingMs(): number;
  signal: AbortSignal;
  onReady(): void;
  noFix?: boolean;
}

type Event = (action: string, fields: object) => void;
const unknownSession = { sessionId: null, subagentSessionId: null, usage: null };

function interrupted(attempt: number) {
  return { state: 'INTERRUPTED', finalState: attempt >= 3 ? 'NEEDS_REVIEW' : 'INTERRUPTED' };
}

function rejection(result: FixAttempt, allowed: string[]) {
  if (result.changedFiles.some(file => !allowed.includes(file))) return 'outside-allowed-files';
  if (redactedJson({ diff: result.diff }) !== JSON.stringify({ diff: result.diff })) return 'sensitive-diff';
  return checkPatch(result).violations[0]?.rule;
}

function latest(history: LedgerRecord[]) {
  return new Map(history.filter(e => ['fix_started', 'fix_finished', 'candidate_missing'].includes(String(e.action)))
    .map(e => [String(e.testId), e]));
}

function validCandidate(repoDir: string, hash: unknown) {
  if (typeof hash !== 'string' || !/^[a-f0-9]{64}$/.test(hash)) return false;
  try {
    const patch = readFileSync(join(repoDir, '.flakeledger', 'candidates', `${hash}.patch`));
    return createHash('sha256').update(patch).digest('hex') === hash;
  } catch {
    return false;
  }
}

// Reconcile even if the saved Omega checkpoint is already past the Fixer node.
export async function recoverFixes(runDir: string, repoDir: string, history: LedgerRecord[], event: Event) {
  const valid = new Set<string>();
  for (const [testId, last] of latest(history)) {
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

export async function fixBatch(runDir: string, event: Event, controls: FixControls) {
  const { repoDir, signal, remainingMs, onReady } = controls;
  const rows = [...new Map(readAttempts(runDir).map(row => [row.runKey, row])).values()];
  const history = latest(readLedger(runDir, 'events'));
  const inventory = loadManifest();
  const candidates: string[] = [];
  for (const { testId, verdict, passingSeeds } of classify(rows)) {
    if (verdict !== 'intermittent') continue;
    const last = history.get(testId);
    if (last?.state === 'PATCHED') candidates.push(String(last.diffHash));
    if (last && !['REJECTED_BY_GUARD', 'INTERRUPTED', 'RETRY'].includes(String(last.state))) continue;
    const entry = inventory.find(item => item.testId === testId);
    if (!entry) throw new Error('Unknown fixture for repair');
    const file = testId.split('#')[0]!;
    const module = file.startsWith('fixture/stable/') ? 'fixture/stable/shipping.ts' : file.replace('.test.ts', '.ts');
    const task = { testId, file, module, hypothesis: entry.class, baseCommit: rows[0]!.commit };
    const failingSeeds = rows.filter(row => row.testId === testId && row.outcome === 'fail')
      .map(({ seed, outputTail }) => ({ seed, outputTail }));
    let guardRule = typeof last?.guardRule === 'string' ? last.guardRule : undefined;
    let failure = String(last?.status ?? last?.state);
    for (let attempt = Number(last?.attempt ?? 0) + 1; attempt <= 3; attempt++) {
      if (signal.aborted || remainingMs() < 60_000) break;
      if (attempt > 1 && !guardRule) {
        try {
          await delay(500 * (attempt - 1), undefined, { signal });
        } catch (error) {
          if (signal.aborted) break;
          throw error;
        }
      }
      const timeoutSec = Math.min(300, Math.floor(remainingMs() / 1000));
      if (signal.aborted || timeoutSec < 60) break;
      const runId = resolve(runDir);
      const { branch } = scratch(repoDir, testId, attempt, runId);
      const fields = { role: 'fixer', testId, attempt, branch };
      if (guardRule) event('handoff', { ...fields, role: 'verifier', from: 'verifier', to: 'fixer', guardRule });
      event('fix_started', { ...fields, state: 'PATCHING', timeoutSec });
      let invocation: Invocation | undefined;
      let result: FixAttempt;
      try {
        result = await proposeFix({ repoDir, runId, task, attempt, timeoutSec, remainingMs, signal, onReady,
          onInvocation: info => { invocation = info; }, evidence: { passingSeeds, failingSeeds,
            previous: guardRule ? { guardRule } : attempt > 1 ? { replayTail: failure } : undefined } });
      } catch {
        const terminal = signal.aborted ? interrupted(attempt) : { state: 'ERROR', error: 'Fixer execution failed' };
        event('fix_finished', { ...fields, ...unknownSession, ...invocation, ...terminal });
        break;
      }
      const { exitCode, status, diffHash } = result;
      const details = { ...fields, ...unknownSession, ...invocation, status, diffHash };
      if (signal.aborted) {
        event('fix_finished', { ...details, ...interrupted(attempt) });
        break;
      }
      if (exitCode === 143 || exitCode === 75) {
        event('fix_finished', { ...details, state: attempt < 3 ? 'RETRY' : 'NEEDS_REVIEW' });
        guardRule = undefined;
        failure = `Tirion exited ${exitCode}`;
        continue;
      }
      if (status !== 'ok' && status !== 'incomplete') {
        event('fix_finished', { ...details, state: 'ERROR' });
        break;
      }
      const rule = rejection(result, [file, module]);
      if (!rule) {
        const dir = join(repoDir, '.flakeledger', 'candidates');
        mkdirSync(dir, { recursive: true });
        writeFileSync(join(dir, `${diffHash}.patch`), result.diff, { mode: 0o600 });
        candidates.push(diffHash);
        event('fix_finished', { ...details, state: 'PATCHED' });
        break;
      }
      event('handoff', { ...fields, from: 'fixer', to: 'verifier', diffHash });
      const retry = verifierTarget(true, attempt) === 'fixer' && guardRule !== rule;
      event('fix_finished', { ...details, role: 'verifier', guardRule: rule,
        state: retry ? 'REJECTED_BY_GUARD' : 'NEEDS_REVIEW' });
      if (!retry) break;
      guardRule = rule;
    }
  }
  return { candidates };
}

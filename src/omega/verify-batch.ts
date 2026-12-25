import { readFileSync } from 'node:fs';
import { safePath } from '../safe-path.ts';
import type { chaosHook } from '../chaos.ts';
import { classify } from '../classify.ts';
import { git } from '../fixer.ts';
import { effectKey, recoverLedger, scrub, type LedgerRecord } from '../ledger.ts';
import { RemoteChanged } from '../remote.ts';
import { HeadMismatch, publish, publicationCommands, type PublicationOptions } from '../publisher.ts';
import { buildReceipt, savedGate, writeReceipt, type Receipt } from '../receipt.ts';
import { pollGate, prIssues } from '../sonar.ts';
import { readAttempts, readLedger, readManifest } from '../run-data.ts';
import { verify, type Verified } from '../verifier.ts';
import { verifierTarget } from './crew.ts';
import { fixBatch, latest, repairTask, type FixControls } from './fix-batch.ts';

export type Publisher = PublicationOptions & { suspended: boolean };

interface Batch {
  runDir: string;
  fixer: FixControls;
  event(action: string, fields: object): void;
  publisher: Publisher;
  chaos?: ReturnType<typeof chaosHook>;
}

async function check(batch: Batch, fix: LedgerRecord, seeds: ReturnType<typeof classify>[number], maxSeed: number) {
  const { runDir, fixer, event } = batch;
  const { repoDir } = fixer;
  const { testId } = seeds;
  const attempt = Number(fix.attempt);
  const diffHash = String(fix.diffHash);
  const fields = { role: 'verifier', testId, attempt, diffHash };
  const { commit, runId } = readManifest(runDir);
  const task = repairTask(testId, commit, fixer.inventory);
  const history = readLedger(runDir, 'events').filter(e => e.action === 'verification_sample' && e.testId === testId &&
    e.diffHash === diffHash && e.attempt === attempt && e.commit === commit) as unknown as Parameters<typeof verify>[0]['history'];
  try {
    if (!/^[a-f0-9]{64}$/.test(diffHash)) throw new Error('Invalid candidate hash');
    const diff = readFileSync(safePath(repoDir, `.flakeledger/candidates/${diffHash}.patch`), 'utf8');
    return await verify({ repoDir, runId, policy: fixer.replay, sandbox: fixer.sandbox, history, task, parentSha: fix.parentSha as string | undefined, fixAttempt: { attempt, diff, diffHash }, seeds: { ...seeds, maxSeed },
      remainingMs: () => fixer.signal.aborted ? 0 : fixer.remainingMs(),
      onCandidate: candidateSha => event('verification_candidate', { ...fields, commit, candidateSha }),
      onSample: (stage, sample) => event('verification_sample', { ...fields, commit, candidateSha: sample.candidateSha, stage, sample }),
      onGuardOk: () => { if (!history?.length) event('guard_checked', { ...fields, state: 'GUARD_OK' }); } });
  } catch {
    return { verdict: 'ERROR', change: undefined, evidence: undefined } as const;
  }
}

function finish(batch: Batch, history: LedgerRecord[], fix: LedgerRecord, result: Awaited<ReturnType<typeof check>>) {
  const { verdict } = result;
  const { testId, diffHash } = fix;
  const attempt = Number(fix.attempt);
  const guardRule = result.change?.guards.rulesHit.join(', ') || undefined;
  const failed = result.evidence?.replay.at(-1);
  const replayTail = verdict === 'REPLAY_FAILED' ? `Seed ${failed?.seed}: ${failed?.outputTail}` : undefined;
  const retryable = verdict === 'REJECTED_BY_GUARD' || verdict === 'REPLAY_FAILED';
  const repeated = history.some(e => e.action === 'verification_finished' && e.testId === testId &&
    (e.verdict === 'REPLAY_FAILED' || e.verdict === 'REJECTED_BY_GUARD') && (guardRule ? e.guardRule === guardRule : e.replayTail === replayTail || e.diffHash === diffHash));
  const retry = retryable && !repeated && verifierTarget(true, attempt) === 'fixer';
  const state = (retryable && !retry) || verdict === 'INSUFFICIENT_EVIDENCE' ? 'NEEDS_REVIEW' : verdict;
  batch.event('verification_finished', { role: 'verifier', testId, diffHash, attempt, result, verdict, state, guardRule, replayTail });
  return retry;
}

export async function reviewDraft(batch: Batch, receipt: Receipt, url: string) {
  const { runDir, fixer, publisher } = batch;
  const { gh } = publicationCommands(fixer.repoDir, fixer.signal, runDir);
  const headSha = receipt.change.candidateSha;
  async function view() {
    const pr = JSON.parse(await gh('pr', 'view', url, '--json', 'number,headRefOid,body'));
    if (pr.headRefOid !== headSha || !Number.isSafeInteger(pr.number) || pr.number < 1) {
      throw new HeadMismatch('No matching PR head');
    }
    return pr;
  }
  function stopped() {
    if (!fixer.stopRequested?.() && !fixer.signal.aborted) return false;
    batch.event('stopped_before_effect', { role: 'publisher', receiptId: receipt.receiptId, candidateSha: headSha, url });
    return true;
  }
  const projectKey = fixer.inventory?.sonarProjectKey;
  if (fixer.inventory && !projectKey) return;
  const draft = await view();
  const saved = savedGate(runDir, receipt);
  const result = saved ?? await pollGate({ projectKey, headSha, gh, pullRequest: draft.number, repoDir: fixer.repoDir,
    fetch: publisher.sonarFetch, signal: fixer.signal, timeoutMs: Math.min(60_000, fixer.remainingMs()) });
  if (stopped() || result.gate === 'unknown') return;
  const sonarIssues = result.gate === 'fail' ? saved?.issues ?? await prIssues({ projectKey, pullRequest: draft.number,
    fetch: publisher.sonarFetch, signal: AbortSignal.any([fixer.signal, AbortSignal.timeout(10_000)]) }) : undefined;
  const current = await view();
  const body = writeReceipt(runDir, receipt, sonarIssues ? { ...result, issues: sonarIssues } : result);
  await savePattern(fixer, runDir, receipt);
  if (current.body !== body) {
    if (stopped()) return;
    await gh('pr', 'edit', String(current.number), '--body', body);
  }
  if (!sonarIssues) return { ...result, state: 'READY_FOR_REVIEW', verification: 'VERIFIED' } as const;
  const repair = receipt.sonar.repairRounds === 0 && Number(receipt.tirion.attempts) < 3 &&
    sonarIssues.length > 0 && sonarIssues.every(issue => receipt.change.files.includes(issue.file));
  return { ...result, state: repair ? 'SONAR_REPAIR' : 'NEEDS_REVIEW', sonarIssues, verification: 'UNVERIFIED' };
}

function requestRepair(event: Batch['event'], fix: LedgerRecord, candidateSha: string, sonarIssues: unknown) {
  const { testId, attempt } = fix;
  event('sonar_repair_requested', { role: 'verifier', testId, attempt, candidateSha, state: 'SONAR_REPAIR', sonarIssues });
  event('handoff', { role: 'verifier', from: 'verifier', to: 'fixer', testId, reason: 'sonar' });
  return true;
}

async function savePattern(fixer: Pick<FixControls, 'memoryDir' | 'repoDir'>, runDir: string, receipt: Receipt) {
  if (!fixer.memoryDir) return;
  try {
    const { rememberReceipt } = await import('../flake-memory.ts');
    await rememberReceipt(fixer.memoryDir, runDir, fixer.repoDir, receipt, 'REPLAY_OK');
  } catch {
    console.warn('Could not save verified flake pattern; continuing without memory.');
  }
}

// A resumed workflow may skip the verifier entirely, including after publication_finished.
export async function reconcilePatterns(options: { runDir: string; repoDir: string; memoryDir?: string }, events: LedgerRecord[]) {
  if (!options.memoryDir) return;
  const verified = events.filter(e => e.action === 'verification_finished' && e.verdict === 'REPLAY_OK');
  const rows = recoverLedger(safePath(options.runDir, 'receipts.jsonl')).records;
  for (const row of new Map(rows.map(r => [r.receiptId, r])).values()) {
    const receipt = row as unknown as Receipt;
    if (verified.some(e => e.testId === receipt.test.id && e.diffHash === receipt.change.diffHash &&
        (e.result as Verified).candidateSha === receipt.change.candidateSha)) {
      await savePattern(options, options.runDir, receipt);
    }
  }
}

async function deliver(batch: Batch, fix: LedgerRecord, result: Verified) {
  const { runDir, fixer: { repoDir }, event } = batch;
  const { runId, commit } = readManifest(runDir);
  const task = repairTask(String(fix.testId), commit, batch.fixer.inventory);
  const receipt = buildReceipt(runId, task, fix, result, batch.fixer.inventory?.sonarProjectKey, runDir);
  writeReceipt(runDir, receipt);
  await savePattern(batch.fixer, runDir, receipt);
  if (batch.fixer.stopRequested?.()) return;
  const fields = { role: 'publisher', testId: task.testId, attempt: fix.attempt, receiptId: receipt.receiptId,
    candidateSha: result.candidateSha, effectKey: effectKey(receipt.taskId, 'pr', result.candidateSha), verification: 'UNVERIFIED' };
  const prior = readLedger(runDir, 'events').findLast(e => e.action === 'publication_finished' &&
    e.testId === task.testId && e.attempt === fix.attempt && e.candidateSha === result.candidateSha);
  if (prior?.state === 'SONAR_REPAIR') return requestRepair(event, fix, result.candidateSha, prior.sonarIssues);
  if (batch.publisher.suspended) return;
  try {
    if ((await git(repoDir, 'rev-parse', 'HEAD')).trim() !== commit) {
      event('publication_finished', { ...fields, state: 'STALE' });
      return;
    }
    const url = await publish({ runDir, repoDir, receipt, ...batch.publisher, chaos: batch.chaos });
    if (!url) {
      event('publication_finished', { ...fields, state: 'NEEDS_REVIEW' });
      return;
    }
    if (batch.fixer.inventory && !batch.fixer.inventory.sonarProjectKey) {
      event('publication_finished', { ...fields, state: 'NEEDS_REVIEW', gate: 'unknown', url, reason: 'Missing sonarProjectKey' });
      return;
    }
    event('publication_finished', { ...fields, state: 'SONAR_PENDING', url });
    if (batch.fixer.stopRequested?.()) return;
    const review = await reviewDraft(batch, receipt, url);
    if (!review) return;
    event('publication_finished', { ...fields, url, ...review });
    if (review.state === 'SONAR_REPAIR') {
      return requestRepair(event, fix, result.candidateSha, review.sonarIssues);
    }
  } catch (error) {
    if (error instanceof RemoteChanged) throw error;
    if (error instanceof HeadMismatch) {
      event('publication_finished', { ...fields, state: 'NEEDS_REVIEW', reason: error.message });
      return;
    }
    // Subprocess errors can contain credentials or the entire receipt.
    const reason = scrub(error instanceof Error && error.message === 'Publication command failed'
      ? error.message : 'Publication incomplete; resume to reconcile');
    event('publish_failed', { ...fields, state: 'WAITING_EXTERNAL', reason });
    batch.publisher.suspended = true;
    event('publishing_suspended', { ...fields, reason });
  }
}

function covers({ candidateSha, evidence }: Verified, failingSeeds: number[]) {
  const passed = new Set(evidence.replay.filter(r => r.candidateSha === candidateSha && r.outcome === 'pass').map(r => r.seed));
  return [...failingSeeds, ...evidence.freshSeeds].every(seed => passed.has(seed)) &&
    failingSeeds.every(seed => evidence.failingSeeds.includes(seed));
}

function publicationDone(history: LedgerRecord[], testId: string, candidateSha: string, publisher: Publisher) {
  return publisher.suspended || history.some(e => e.action === 'publication_finished' && e.testId === testId &&
    e.candidateSha === candidateSha && (!publisher.publish || (e.state !== 'SONAR_PENDING' && e.state !== 'SONAR_REPAIR' && (e.url || e.reason))));
}

export async function verifyBatch(input: Omit<Batch, 'publisher'> & PublicationOptions & { publisher?: Publisher }, savedOnly = false) {
  const { runDir, event, fixer, publish, gitRemote, sonarFetch } = input;
  const batch = { ...input, publisher: input.publisher ?? { publish, gitRemote, sonarFetch, suspended: false } };
  const rows = [...new Map(readAttempts(runDir).map(row => [row.runKey, row])).values()];
  const maxSeed = rows.reduce((max, row) => Math.max(max, row.seed), 0);
  const verdicts: string[] = [];
  for (const seeds of classify(rows)) {
    if (seeds.verdict !== 'intermittent') continue;
    const id = seeds.testId;
    for (let round = 0; round < 3 && !fixer.signal.aborted; round++) {
      if (fixer.stopRequested?.()) break;
      const history = readLedger(runDir, 'events');
      const last = latest(history).get(id);
      if (!last || (savedOnly && last.state !== 'PATCHED' && last.state !== 'VERIFY_INTERRUPTED')) break;
      if (['PATCHED', 'VERIFY_INTERRUPTED', 'REPLAY_OK'].includes(String(last.state))) {
        const fix = latest(history, false).get(id)!;
        const saved = last.state === 'REPLAY_OK' ? last.result as Verified : undefined;
        if (saved && publicationDone(history, id, saved.candidateSha, batch.publisher)) break;
        let verified = saved && covers(saved, seeds.failingSeeds) ? saved : undefined;
        if (!verified) {
          const result = await check(batch, fix, seeds, maxSeed);
          verdicts.push(result.verdict);
          const retry = finish(batch, history, fix, result);
          if (result.verdict === 'REPLAY_OK') verified = result;
          else if (!retry) break;
        }
        if (verified && !await deliver(batch, fix, verified)) break;
      } else if (!['REPLAY_FAILED', 'REJECTED_BY_GUARD', 'INTERRUPTED', 'RETRY', 'SONAR_REPAIR'].includes(String(last.state))) break;
      if (savedOnly) break;
      const next = await fixBatch(runDir, event, fixer, id);
      if (!next.candidates.length) break;
      event('handoff', { role: 'fixer', from: 'fixer', to: 'verifier', testId: id });
    }
  }
  return { verdicts };
}

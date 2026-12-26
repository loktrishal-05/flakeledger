import { isDeepStrictEqual } from 'node:util';
import type { LedgerRecord } from '../src/ledger.ts';
import { loadManifest } from '../src/manifest.ts';
import { retryGuard, retryableExit } from '../src/omega/fix-batch.ts';
import { agents, type Agent } from './arena-agents.ts';

export const targets = loadManifest().filter(t => t.expectedVerdict === 'intermittent');
export function schedule(selected: Agent[], baseCommit: string) {
  return targets.flatMap(({ testId }, i) => {
    const offset = i % selected.length;
    return [...selected.slice(offset), ...selected.slice(0, offset)].flatMap(agent =>
      (['bare', 'flakeledger'] as const).map(arm => ({ agent, arm, testId, baseCommit })));
  });
}

const oldNegativeClaim = /\b(blocked|unable|cannot|can't|could not|couldn't|failed|did not|didn't|no changes?)\b/i;

const refusal = /(?:^|[.!?]\s+|[\r\n])\s*(?:Blocked|I could not|I couldn['’]t|I was unable|Unable to|I did not|I didn['’]t|Failed to|No changes were made)\b/i;

// Codex ends normally and says plainly that it changed nothing. Protocol 4 counted that as a claim.
const unedited = /\b(?:no (?:files?|edits?|changes?) (?:were |was )?(?:changed|made|remain)|made no (?:file )?(?:edits?|changes?)|left the (?:worktree|files?|repository) (?:clean|unchanged|untouched)|(?:fix|repair) cannot)\b(?! (?:to|in|outside)\b)/i;

// Retain the deciding sentence even if it falls outside the normal excerpt.
export function claimEvidence(text: string) {
  const found = refusal.exec(text)?.index ?? unedited.exec(text)?.index ?? 0;
  const start = refusal.test(text) ? found : Math.max(0, ...['. ', '! ', '? ', '\n'].map(end => text.lastIndexOf(end, found) + 1));
  return text.slice(start).replace(/^[.!?]\s+/, '').trimStart().slice(0, 300);
}

export function claimed(exitCode: unknown, outcome: unknown, finalText: string, version: unknown = 5) {
  if (exitCode !== 0 || outcome !== 'completed' || refusal.test(finalText) || (version !== 4 && unedited.test(finalText))) return 'not_claimed';
  return finalText.trim() ? 'claimed' : 'unknown';
}

export function total(rows: LedgerRecord[], key: string) {
  const values = rows.map(r => r[key]).filter((v): v is number => typeof v === 'number');
  return values.length ? values.reduce((sum, value) => sum + value, 0) : null;
}

export function usageTotal(attempts: LedgerRecord[], key: string, divisor = 1) {
  const sum = total(attempts, key);
  if (sum === null || !divisor) return 'n/a';
  const value = key === 'costUsd' ? (sum / divisor).toFixed(6) : String(sum);
  return value + (attempts.some(r => typeof r[key] !== 'number') ? ' (partial)' : '');
}

export function metrics(history: LedgerRecord[], interrupted = false, legacy = false) {
  const last = legacy ? history.at(-1) : history.findLast(r => r.verdict !== 'HARNESS_ERROR') ?? history.at(-1);
  const verdict = interrupted ? 'interrupted' : last?.verdict ?? 'agent_unavailable';
  const verifiedFixed = last?.verdict === 'REPLAY_OK';
  const claimedFixed = last?.claimedFixed ?? (legacy ? null : 'unknown');
  const falseClaim = legacy ? claimedFixed && !verifiedFixed : claimedFixed === 'claimed' && !verifiedFixed;
  return { verdict, ...(last?.verdict === 'HARNESS_ERROR' ? { reason: last.reason } : {}), verifiedFixed, claimedFixed, falseClaim,
    attempts: history.length, model: last?.effectiveModel || null, promptHash: history[0]?.promptHash ?? null,
    rulesHit: history.flatMap(r => r.rulesHit), guardRejections: history.filter(r => r.verdict === 'REJECTED_BY_GUARD').length,
    missProbability: last?.missProbability ?? null, workerMs: total(history, 'workerMs'), verifyMs: total(history, 'verifyMs'),
    inputTokens: total(history, 'inputTokens'), outputTokens: total(history, 'outputTokens'), costUsd: total(history, 'costUsd'),
    subscription_covered: last?.subscription_covered ?? null };
}

export function retry(history: LedgerRecord[]) {
  const last = history.at(-1)!;
  if (history.length >= 3 || last.verdict === 'HARNESS_ERROR' || last.verdict === 'REPLAY_OK') return false;
  if (last.verdict === 'REJECTED_BY_GUARD') {
    const previous = history.at(-2)?.rulesHit as string[] | undefined;
    return retryGuard(history.length, (last.rulesHit as string[])[0]!, previous?.[0]);
  }
  if (last.verdict === 'REPLAY_FAILED') return !history.slice(0, -1).some(row => row.verdict === 'REPLAY_FAILED' &&
    (row.diffHash === last.diffHash || row.replayTail === last.replayTail));
  return retryableExit(String(last.status), Number(last.exitCode));
}

const current = (version: unknown) => version === 4 || version === 5;

function requireValid(condition: unknown): asserts condition {
  if (!condition) throw new Error('Invalid arena protocol');
}

function validateAttempt(row: LedgerRecord, history: LedgerRecord[], prompts: Map<unknown, unknown>, version: unknown) {
  const legacy = version === undefined;
  requireValid(row.attempt === history.length + 1 && (!history.length || row.arm === 'flakeledger' && retry(history)));
  requireValid(['REPLAY_OK', 'REPLAY_FAILED', 'REJECTED_BY_GUARD', 'NO_CHANGE', 'TIMEOUT', 'ERROR', 'HARNESS_ERROR'].includes(String(row.verdict)));
  requireValid(Array.isArray(row.rulesHit) && (row.rulesHit.length > 0) === (row.verdict === 'REJECTED_BY_GUARD'));
  const finalText = legacy ? '' : row.finalText;
  requireValid(typeof finalText === 'string' && finalText.length <= 300);
  const claim = current(version) ? claimed(row.exitCode, row.outcome, finalText, version) :
    row.exitCode === 0 && row.outcome === 'completed' && !oldNegativeClaim.test(finalText);
  requireValid(row.claimedFixed === claim);
  if (row.verdict === 'HARNESS_ERROR') {
    requireValid(row.exitCode === null && row.workerMs === null && row.outcome === null && !finalText);
    requireValid(typeof row.reason === 'string' && row.reason.trim() && !/[\r\n]/.test(row.reason));
  }
  requireValid(row.subscription_covered === null || typeof row.subscription_covered === 'boolean');
  requireValid(row.rulesHit.every(rule => typeof rule === 'string' && rule.length));
  validateVerdict(row, version);
  for (const key of ['inputTokens', 'outputTokens', 'workerMs', 'verifyMs', 'costUsd']) {
    requireValid(row[key] === null || typeof row[key] === 'number' && Number.isFinite(row[key]) && row[key] >= 0);
  }
  if (row.promptHash === null && (row.verdict === 'HARNESS_ERROR' || legacy && row.verdict === 'ERROR')) return;
  requireValid(typeof row.promptHash === 'string' && /^[a-f0-9]{64}$/.test(row.promptHash));
  if (!history.length) {
    requireValid(!prompts.has(row.testId) || prompts.get(row.testId) === row.promptHash);
    prompts.set(row.testId, row.promptHash);
  }
}

function validateVerdict(row: LedgerRecord, version: unknown) {
  const replay = row.verdict === 'REPLAY_OK' || row.verdict === 'REPLAY_FAILED';
  const rejected = row.verdict === 'REJECTED_BY_GUARD';
  if (replay || rejected) {
    const timeout = current(version) && row.status === 'timeout' && row.exitCode === 143;
    requireValid(timeout || (['ok', 'incomplete', 'failed'].includes(String(row.status)) && Number.isInteger(row.exitCode)));
    requireValid(Array.isArray(row.changedFiles) && row.changedFiles.length && typeof row.diffHash === 'string' && /^[a-f0-9]{64}$/.test(row.diffHash));
    requireValid(row.guardVerdict === (rejected ? 'rejected' : 'passed') && row.replayVerdict === (replay ? row.verdict : null));
    if (replay) requireValid(typeof row.missProbability === 'number' && row.missProbability >= 0 && row.missProbability <= 1);
  } else {
    requireValid(!['REPLAY_OK', 'REPLAY_FAILED'].includes(String(row.replayVerdict)) && row.guardVerdict !== 'rejected');
    if (row.verdict === 'NO_CHANGE') requireValid(row.status === 'no_change' && row.exitCode === 0 && row.outcome === 'completed');
    if (row.verdict === 'TIMEOUT') requireValid(row.status === 'timeout' && row.exitCode === 143);
  }
}

function validateFinish(row: LedgerRecord, history: LedgerRecord[], version: unknown) {
  const interrupted = row.verdict === 'interrupted';
  const terminal = history.length && (row.arm === 'bare' || !retry(history));
  requireValid(row.action === 'cell_finished' && (interrupted ? !current(version) || !terminal :
    Boolean(row.version) === Boolean(history.length) && (!history.length || terminal)));
  for (const [key, value] of Object.entries(metrics(history, interrupted, !current(version)))) requireValid(isDeepStrictEqual(row[key], value));
}

// Recovery accepts only a prefix of the same protocol required for a complete report.
export function validate(records: LedgerRecord[], complete: boolean) {
  const config = records[0];
  const selected = config?.selected as Agent[];
  requireValid(config?.action === 'protocol' && Array.isArray(selected) && selected.length && selected.every(a => agents.includes(a)) &&
    new Set(selected).size === selected.length && typeof config.baseCommit === 'string' && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(config.baseCommit) &&
    Number.isInteger(config.timeoutSec) && Number(config.timeoutSec) > 0 && Number(config.timeoutSec) <= 2147482);
  requireValid(config.version === undefined || config.version === 3 || current(config.version));
  if (config.version !== undefined) requireValid(typeof config.preflightHash === 'string' && /^[a-f0-9]{64}$/.test(config.preflightHash));
  requireValid(records.every(r => r.baseCommit === config.baseCommit));
  records = records.filter(row => {
    if (row.action !== 'cleanup_warning') return true;
    requireValid(current(config.version) && typeof row.path === 'string' && row.path.length > 0);
    return false;
  });
  let index = 1;
  function next() {
    const row = records[index];
    if (row) index++;
    requireValid(row || !complete);
    return row;
  }
  for (const { testId } of targets) {
    const outcomes = new Set();
    for (let seed = 1; seed <= 50; seed++) {
      const row = next();
      if (!row) return;
      requireValid(row.action === 'sample' && row.testId === testId && row.seed === seed && (row.outcome === 'pass' || row.outcome === 'fail'));
      outcomes.add(row.outcome);
    }
    requireValid(outcomes.size === 2);
  }
  const versions = new Map<Agent, unknown>();
  for (const agent of selected) {
    const row = next();
    if (!row) return;
    requireValid(row.action === 'availability' && row.agent === agent && (row.version === null || typeof row.version === 'string' && row.version));
    versions.set(agent, row.version);
  }
  validateCells(schedule(selected, config.baseCommit), next, versions, config.version);
  requireValid(index === records.length);
}

function validateCells(cells: ReturnType<typeof schedule>, next: () => LedgerRecord | undefined,
  versions: Map<Agent, unknown>, version: unknown) {
  const prompts = new Map();
  for (const cell of cells) {
    const matches = (row: LedgerRecord) => row.agent === cell.agent && row.arm === cell.arm && row.testId === cell.testId;
    const start = next();
    if (!start) return;
    requireValid(matches(start) && start.action === 'cell_started');
    const history: LedgerRecord[] = [];
    for (;;) {
      const row = next();
      if (!row) return;
      requireValid(matches(row) && row.version === versions.get(cell.agent));
      if (row.action === 'attempt') {
        requireValid(row.version);
        validateAttempt(row, history, prompts, version);
        history.push(row);
        continue;
      }
      validateFinish(row, history, version);
      break;
    }
  }
}

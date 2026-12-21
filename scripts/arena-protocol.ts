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

export function total(rows: LedgerRecord[], key: string) {
  if (!rows.length || rows.some(r => typeof r[key] !== 'number')) return null;
  return rows.reduce((sum, r) => sum + Number(r[key]), 0);
}

export function metrics(history: LedgerRecord[], interrupted = false) {
  const last = history.at(-1);
  const verdict = interrupted ? 'interrupted' : last?.verdict ?? 'agent_unavailable';
  const verifiedFixed = last?.verdict === 'REPLAY_OK';
  const claimedFixed = last?.claimedFixed ?? null;
  return { verdict, verifiedFixed, claimedFixed, falseClaim: claimedFixed === null ? null : claimedFixed && !verifiedFixed,
    attempts: history.length, model: last?.effectiveModel || null, promptHash: history[0]?.promptHash ?? null,
    rulesHit: history.flatMap(r => r.rulesHit), guardRejections: history.filter(r => r.verdict === 'REJECTED_BY_GUARD').length,
    missProbability: last?.missProbability ?? null, workerMs: total(history, 'workerMs'), verifyMs: total(history, 'verifyMs'),
    inputTokens: total(history, 'inputTokens'), outputTokens: total(history, 'outputTokens'), costUsd: total(history, 'costUsd'),
    subscription_covered: last?.subscription_covered ?? null };
}

export function retry(history: LedgerRecord[]) {
  const last = history.at(-1)!;
  if (history.length >= 3) return false;
  if (last.verdict === 'REJECTED_BY_GUARD') {
    const previous = history.at(-2)?.rulesHit as string[] | undefined;
    return retryGuard(history.length, (last.rulesHit as string[])[0]!, previous?.[0]);
  }
  if (last.verdict === 'REPLAY_FAILED') return !history.slice(0, -1).some(row => row.verdict === 'REPLAY_FAILED' &&
    (row.diffHash === last.diffHash || row.replayTail === last.replayTail));
  return retryableExit(String(last.status), Number(last.exitCode));
}

function requireValid(condition: unknown): asserts condition {
  if (!condition) throw new Error('Invalid arena protocol');
}

function validateAttempt(row: LedgerRecord, history: LedgerRecord[], prompts: Map<unknown, unknown>) {
  requireValid(row.attempt === history.length + 1 && (!history.length || row.arm === 'flakeledger' && retry(history)));
  requireValid(['REPLAY_OK', 'REPLAY_FAILED', 'REJECTED_BY_GUARD', 'NO_CHANGE', 'TIMEOUT', 'ERROR'].includes(String(row.verdict)));
  requireValid(Array.isArray(row.rulesHit) && (row.rulesHit.length > 0) === (row.verdict === 'REJECTED_BY_GUARD'));
  requireValid(row.claimedFixed === (row.exitCode === 0 && row.outcome === 'completed'));
  requireValid(row.subscription_covered === null || typeof row.subscription_covered === 'boolean');
  requireValid(row.rulesHit.every(rule => typeof rule === 'string' && rule.length));
  const replay = row.verdict === 'REPLAY_OK' || row.verdict === 'REPLAY_FAILED';
  const rejected = row.verdict === 'REJECTED_BY_GUARD';
  if (replay || rejected) {
    requireValid(['ok', 'incomplete', 'failed'].includes(String(row.status)) && Number.isInteger(row.exitCode));
    requireValid(Array.isArray(row.changedFiles) && row.changedFiles.length && typeof row.diffHash === 'string' && /^[a-f0-9]{64}$/.test(row.diffHash));
    requireValid(row.guardVerdict === (rejected ? 'rejected' : 'passed') && row.replayVerdict === (replay ? row.verdict : null));
    if (replay) requireValid(typeof row.missProbability === 'number' && row.missProbability >= 0 && row.missProbability <= 1);
  } else {
    requireValid(!['REPLAY_OK', 'REPLAY_FAILED'].includes(String(row.replayVerdict)) && row.guardVerdict !== 'rejected');
    if (row.verdict === 'NO_CHANGE') requireValid(row.status === 'no_change' && row.claimedFixed);
    if (row.verdict === 'TIMEOUT') requireValid(row.status === 'timeout' && row.exitCode === 143);
  }
  for (const key of ['inputTokens', 'outputTokens', 'workerMs', 'verifyMs', 'costUsd']) {
    requireValid(row[key] === null || typeof row[key] === 'number' && Number.isFinite(row[key]) && row[key] >= 0);
  }
  if (row.promptHash === null && row.verdict === 'ERROR') return;
  requireValid(typeof row.promptHash === 'string' && /^[a-f0-9]{64}$/.test(row.promptHash));
  if (!history.length) {
    requireValid(!prompts.has(row.testId) || prompts.get(row.testId) === row.promptHash);
    prompts.set(row.testId, row.promptHash);
  }
}

// Recovery accepts only a prefix of the same protocol required for a complete report.
export function validate(records: LedgerRecord[], complete: boolean) {
  const config = records[0];
  const selected = config?.selected as Agent[];
  requireValid(config?.action === 'protocol' && Array.isArray(selected) && selected.length && selected.every(a => agents.includes(a)) &&
    new Set(selected).size === selected.length && typeof config.baseCommit === 'string' && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(config.baseCommit) &&
    Number.isInteger(config.timeoutSec) && Number(config.timeoutSec) > 0 && Number(config.timeoutSec) <= 2147482);
  requireValid(records.every(r => r.baseCommit === config.baseCommit));
  let index = 1;
  function next() {
    const row = records[index++];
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
  const prompts = new Map();
  for (const cell of schedule(selected, config.baseCommit)) {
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
        validateAttempt(row, history, prompts);
        history.push(row);
        continue;
      }
      const interrupted = row.verdict === 'interrupted';
      requireValid(row.action === 'cell_finished' && (interrupted || (Boolean(row.version) === Boolean(history.length) &&
        (!history.length || cell.arm === 'bare' || !retry(history)))));
      for (const [key, value] of Object.entries(metrics(history, interrupted))) requireValid(isDeepStrictEqual(row[key], value));
      break;
    }
  }
  requireValid(index === records.length);
}

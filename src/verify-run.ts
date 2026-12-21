import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { effectKey, environmentSecrets, InvalidLedgerJson, loadLines, scrub, verifyChain, type LedgerRecord } from './ledger.ts';
import { markdown, reportData } from './report.ts';
import { renderDashboard } from './dashboard.ts';
import { ist, readManifest, validateAttempts } from './run-data.ts';
import { safePath } from './safe-path.ts';

function scanText(text: string, secrets: string[]) {
  const normalized = text.replaceAll('\\', '/');
  if (scrub(text, secrets) !== text || /gh[ousr]_[A-Za-z0-9_]+/.test(text) ||
      /\/(?:users|home)\/+[^/\s]+/i.test(normalized) || normalized.includes('/root/')) {
    throw new Error('Possible home path or token');
  }
}

function scanFiles(dir: string, secrets: string[]) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    scanText(entry.name, secrets);
    const path = safePath(dir, entry.name);
    if (entry.isDirectory()) scanFiles(path, secrets);
    else if (entry.isFile()) {
      try {
        scanText(readFileSync(path, 'utf8'), secrets);
      } catch (error) {
        if (entry.name === 'morning-report.html') throw new DashboardMismatch();
        throw error;
      }
    }
    else throw new Error('Unexpected file type');
  }
}

class DashboardMismatch extends Error {
  constructor() { super('Dashboard mismatch'); }
}

class BrokenChain extends Error {}

function ledger(dir: string, name: string) {
  const broken = (seq: number) => new BrokenChain(`${name}.jsonl hash chain broken at seq ${seq}`);
  try {
    const { records, droppedTail } = loadLines(safePath(dir, `${name}.jsonl`));
    const check = verifyChain(records);
    if (!check.ok || droppedTail) throw broken(check.firstBadSeq ?? records.length + 1);
    return records;
  } catch (error) {
    if (error instanceof InvalidLedgerJson) throw broken(error.firstBadSeq);
    throw error;
  }
}

function timestamp(value: unknown) {
  if (typeof value !== 'string' || new Date(value).toISOString() !== value) throw new Error('Invalid timestamp');
  return Date.parse(value);
}

class WorkTimingError extends Error {}

const maxClockStepMs = 2_000;

function largestGap(events: LedgerRecord[], start: number, end: number) {
  let previous = start;
  let largest = 0;
  let regressions = 0;
  let maxRegression = 0;
  // The verified chain defines work order, even when the wall clock steps back.
  for (const { action, ts, seq } of events) {
    if (action !== 'attempt_done' && action !== 'heartbeat') continue;
    const current = timestamp(ts);
    if (current > end) throw new WorkTimingError(`work event after manifest end at seq ${seq}`);
    const regression = previous - current;
    if (regression > maxClockStepMs) throw new WorkTimingError(`clock regression of ${regression} ms at seq ${seq}`);
    if (current < start) throw new WorkTimingError(`work event before manifest start at seq ${seq}`);
    if (regression > 0) {
      regressions++;
      maxRegression = Math.max(maxRegression, regression);
    }
    largest = Math.max(largest, current - previous);
    previous = current;
  }
  return { gap: Math.max(largest, end - previous), regressions, maxRegression };
}

function validTime(utc: unknown, local: unknown) {
  return typeof utc === 'string' && new Date(utc).toISOString() === utc && ist(utc) === local;
}

function auditManifest(dir: string, events: LedgerRecord[]) {
  const manifest = readManifest(dir);
  const { startUtc, startIst, endedAtUtc, endedAtIst, commit } = manifest;
  const last = events.at(-1);
  if (!validTime(startUtc, startIst) || !validTime(endedAtUtc, endedAtIst) || startUtc > endedAtUtc! ||
      !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(commit) ||
      events.find(e => e.action === 'shift_started')?.ts !== startUtc || last?.ts !== endedAtUtc ||
      !['shift_finished', 'shift_stopped'].includes(String(last?.action))) throw new Error('Run manifest');
  return { commit, start: Date.parse(startUtc), end: Date.parse(endedAtUtc!) };
}

function auditAttempts(records: LedgerRecord[], events: LedgerRecord[], commit: string) {
  const attempts = validateAttempts(records);
  const remaining = new Map(attempts.map(row => [row.runKey, row]));
  if (remaining.size !== attempts.length) throw new Error('Duplicate runKey');
  for (const row of attempts) {
    if (timestamp(row.startedAt) > timestamp(row.endedAt)) throw new Error('Reversed attempt');
    if (row.commit !== commit || !['pass', 'fail', 'error'].includes(row.outcome)) throw new Error('Invalid attempt');
  }
  for (const event of events) {
    if (event.action !== 'attempt_done') continue;
    const key = String(event.runKey);
    if (remaining.get(key)?.outcome !== event.outcome || !remaining.delete(key)) throw new Error('Unexpected attempt_done');
  }
  if (remaining.size) throw new Error('Missing attempt_done');
  const counts = ['pass', 'fail', 'error'].map(outcome =>
    `${outcome}: ${attempts.filter(row => row.outcome === outcome).length}`);
  return { count: attempts.length, line: `Attempts run: ${attempts.length} (${counts.join(', ')})` };
}

function publicationHead(event: LedgerRecord, receipt: LedgerRecord, done: Map<unknown, LedgerRecord>, ready: boolean) {
  const sha = event.candidateSha;
  const change = receipt.change as { candidateSha?: string } | undefined;
  if (typeof sha !== 'string' || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(sha) || change?.candidateSha !== sha) {
    throw new Error('Candidate mismatch');
  }
  // Older publication_finished events identify the effect through the receipt.
  const key = effectKey(String(receipt.taskId), 'pr', sha);
  const effect = done.get(key);
  if (!effect || (event.effectKey !== undefined && event.effectKey !== key) ||
      (effect.kind !== undefined && effect.kind !== 'pr') || (effect.externalId !== undefined && effect.externalId !== event.url)) {
    throw new Error('Missing matching PR effect');
  }
  const sonar = receipt.sonar as { gate?: string } | undefined;
  if (ready && (sonar?.gate !== 'pass' || (event.gate !== undefined && event.gate !== 'pass'))) {
    throw new Error('Missing passing gate');
  }
  return sha;
}

function matchesRepair(events: LedgerRecord[], repair: LedgerRecord, next: LedgerRecord) {
  const { testId, candidateSha, attempt } = repair;
  if (typeof testId !== 'string' || !testId || testId !== next.testId || (attempt !== 1 && attempt !== 2) ||
      (next.attempt !== 2 && next.attempt !== 3) || next.attempt <= attempt) return false;
  const between = events.slice(events.indexOf(repair) + 1, events.indexOf(next)).filter(e => e.testId === testId);
  const request = between.findIndex(e => e.action === 'sonar_repair_requested' && e.state === 'SONAR_REPAIR' &&
    e.candidateSha === candidateSha && e.attempt === attempt);
  const patch = between.findIndex(e => e.action === 'fix_finished' && e.state === 'PATCHED' &&
    e.attempt === next.attempt && e.parentSha === candidateSha);
  return request >= 0 && patch > request && between.slice(patch + 1).some(e => e.action === 'verification_finished' &&
    e.state === 'REPLAY_OK' && e.attempt === next.attempt && (e.result as LedgerRecord | undefined)?.candidateSha === next.candidateSha);
}

function auditPublication(dir: string, events: LedgerRecord[], effects: LedgerRecord[], receipts: LedgerRecord[]) {
  const completed = effects.filter(row => row.phase === 'DONE');
  const done = new Map(completed.map(row => [row.effectKey, row]));
  if (done.size !== completed.length) throw new Error('Duplicate DONE');
  // A PR found after a crash can be reconciled without a local DONE.
  const intents = new Set<unknown>();
  for (const row of effects) {
    if (row.kind !== 'pr') continue;
    if (row.phase === 'INTENT') intents.add(row.effectKey);
    if (row.phase === 'RECONCILED' && intents.has(row.effectKey) && row.externalId && !done.has(row.effectKey)) {
      done.set(row.effectKey, row);
    }
  }
  const byId = new Map(receipts.map(row => [row.receiptId, row]));
  const heads = new Map<string, string>();
  const repairs = new Map<unknown, LedgerRecord>();
  for (const event of events) {
    const ready = event.state === 'READY_FOR_REVIEW' || event.action === 'READY_FOR_REVIEW';
    const published = ready || event.action === 'pr_opened';
    if (!published && (event.action !== 'publication_finished' || event.state === 'STALE')) continue;
    const receipt = byId.get(event.receiptId);
    if (!receipt || typeof event.receiptId !== 'string') throw new Error('Missing receipt');
    if (!published && !event.url) continue;
    const sha = publicationHead(event, receipt, done, ready);
    if (typeof event.url !== 'string' || !event.url) throw new Error('Invalid PR reference');
    const previous = heads.get(event.url);
    if (previous && previous !== sha) {
      const repair = repairs.get(event.url);
      if (!repair || repair.candidateSha !== previous || byId.get(repair.receiptId)?.taskId !== receipt.taskId ||
          !matchesRepair(events, repair, event)) {
        throw new Error('Invalid PR reference');
      }
      repairs.delete(event.url);
    }
    if (event.state === 'SONAR_REPAIR' && event.gate === 'fail') repairs.set(event.url, event);
    heads.set(event.url, sha);
  }
  for (const [task, row] of new Map(receipts.map(r => [r.taskId, r]))) {
    if (typeof task !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(task)) throw new Error('Invalid receipt');
    const snapshot = JSON.parse(readFileSync(safePath(dir, `receipts/${task}.json`), 'utf8'));
    if (!isDeepStrictEqual(snapshot, row)) throw new Error('Receipt mismatch');
  }
  return heads;
}

// Read only: recovery and report writing would destroy the evidence being checked.
export function verifyRun(dir: string, { official = false, maxGapMin = 15 } = {}) {
  let stage = 'ledgers';
  let timing = '';
  try {
    const attempts = ledger(dir, 'attempts');
    const events = ledger(dir, 'events');
    const effects = ledger(dir, 'effects');
    const receipts = ledger(dir, 'receipts');
    stage = 'manifest';
    const { commit, start, end } = auditManifest(dir, events);
    stage = 'shift timing';
    const { gap, regressions, maxRegression } = largestGap(events, start, end);
    timing = `; span: ${end - start} ms; largest gap: ${gap} ms; clock regressions: ${regressions} (max ${maxRegression} ms)`;
    if (gap > maxGapMin * 60_000 || (official && end - start < 6 * 3_600_000)) throw new Error('Timing limit');
    stage = 'file safety';
    const secrets = environmentSecrets().filter(value => value.length >= 8);
    scanFiles(dir, secrets);
    stage = 'attempts and attempt_done';
    const { count, line } = auditAttempts(attempts, events, commit);
    stage = 'effects and receipts';
    const heads = auditPublication(dir, events, effects, receipts);
    stage = 'report recount';
    const report = readFileSync(safePath(dir, 'morning-report.md'), 'utf8');
    // Reports written before the three-line lead remain valid evidence, so accept both layouts.
    const data = reportData(dir);
    const expected = [markdown(data, secrets), markdown(data), markdown(data, secrets, false), markdown(data, undefined, false)];
    if (!report.split('\n').includes(line) || !expected.includes(report)) throw new Error('Report mismatch');
    stage = 'dashboard';
    const dashboard = safePath(dir, 'morning-report.html');
    if (existsSync(dashboard)) {
      const actual = readFileSync(dashboard);
      if (!actual.equals(Buffer.from(renderDashboard(dir, data)))) {
        throw new DashboardMismatch();
      }
    }
    return { ok: true, heads, summary: `PASS verified ${count} attempts, ${events.length} events, effects, receipts, manifest, report and file safety${timing}` };
  } catch (error) {
    const detail = error instanceof WorkTimingError ? `: ${error.message}` : '';
    const failure = error instanceof BrokenChain || error instanceof DashboardMismatch ? error.message : `verify-run: ${stage}${detail}`;
    return { ok: false, summary: `FAIL ${failure}${timing}` };
  }
}

export async function verifyHeads(heads: Map<string, string>, gh: (...args: string[]) => Promise<string>) {
  try {
    for (const [url, sha] of heads) {
      if (!/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/[1-9]\d*$/.test(url)) return false;
      const pr = JSON.parse(await gh('pr', 'view', url, '--json', 'headRefOid'));
      if (pr.headRefOid !== sha) return false;
    }
    return true;
  } catch {
    return false;
  }
}

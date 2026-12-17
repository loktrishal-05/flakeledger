import { readdirSync, readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { loadLines, scrub, verifyChain, type LedgerRecord } from './ledger.ts';
import { renderReport } from './report.ts';
import { ist, readManifest, validateAttempts } from './run-data.ts';
import { safePath } from './safe-path.ts';

function scanFiles(dir: string) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = safePath(dir, entry.name);
    if (entry.isDirectory()) {
      scanFiles(path);
      continue;
    }
    if (!entry.isFile()) throw new Error('Unexpected file type');
    const text = `${entry.name}\n${readFileSync(path, 'utf8')}`;
    const normalized = text.replaceAll('\\', '/');
    if (scrub(text, []) !== text || /\bgh[ousr]_[A-Za-z0-9_]+/.test(text) ||
        /\/(?:users|home)\/+[^/\s]+/i.test(normalized) || normalized.includes('/root/')) {
      throw new Error('Possible home path or token');
    }
  }
}

function ledger(dir: string, name: string) {
  const { records, droppedTail } = loadLines(safePath(dir, `${name}.jsonl`));
  if (droppedTail || !verifyChain(records).ok) throw new Error(`${name} chain`);
  return records;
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
  return commit;
}

function auditAttempts(dir: string, events: LedgerRecord[], commit: string) {
  const attempts = validateAttempts(ledger(dir, 'attempts'));
  const remaining = new Map(attempts.map(row => [row.runKey, row]));
  if (remaining.size !== attempts.length) throw new Error('Duplicate runKey');
  for (const row of attempts) {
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

function auditPublication(dir: string, events: LedgerRecord[]) {
  const effects = ledger(dir, 'effects');
  const done = effects.filter(row => row.phase === 'DONE');
  if (new Set(done.map(row => row.effectKey)).size !== done.length) throw new Error('Duplicate DONE');
  const receipts = ledger(dir, 'receipts');
  const ids = new Set(receipts.map(row => row.receiptId));
  for (const event of events) {
    if (event.action !== 'publication_finished' || event.state === 'STALE') continue;
    if (!ids.has(event.receiptId) || (event.url && !effects.length)) throw new Error('Missing publication evidence');
  }
  for (const [task, row] of new Map(receipts.map(r => [r.taskId, r]))) {
    if (typeof task !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(task)) throw new Error('Invalid receipt');
    const snapshot = JSON.parse(readFileSync(safePath(dir, `receipts/${task}.json`), 'utf8'));
    if (!isDeepStrictEqual(snapshot, row)) throw new Error('Receipt mismatch');
  }
}

// Read only: recovery and report writing would destroy the evidence being checked.
export function verifyRun(dir: string) {
  let stage = 'events';
  try {
    const events = ledger(dir, stage);
    stage = 'manifest';
    const commit = auditManifest(dir, events);
    stage = 'attempts and attempt_done';
    const { count, line } = auditAttempts(dir, events, commit);
    stage = 'effects and receipts';
    auditPublication(dir, events);
    stage = 'report recount';
    const report = readFileSync(safePath(dir, 'morning-report.md'), 'utf8');
    if (!report.split('\n').includes(line) || report !== renderReport(dir)) throw new Error('Report mismatch');
    stage = 'file safety';
    scanFiles(dir);
    return { ok: true, summary: `PASS verified ${count} attempts, ${events.length} events, effects, receipts, manifest, report and file safety` };
  } catch {
    return { ok: false, summary: `FAIL verify-run: ${stage}` };
  }
}

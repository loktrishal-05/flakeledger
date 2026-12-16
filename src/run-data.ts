import { join } from 'node:path';
import { loadLines, runKey, verifyChain, type LedgerRecord } from './ledger.ts';
import type { AttemptResult } from './runner.ts';

export function ist(utc: string) {
  return new Date(Date.parse(utc) + 330 * 60_000).toISOString().replace('Z', '+05:30');
}

export function readLedger(runDir: string, name: 'attempts' | 'events') {
  const { records } = loadLines(join(runDir, `${name}.jsonl`));
  const check = verifyChain(records);
  if (!check.ok) throw new Error(`Invalid ${name} at line ${check.firstBadSeq}: ${check.reason}`);
  return records;
}

type Attempt = LedgerRecord & AttemptResult & { commit: string; runKey: string };

export function readAttempts(runDir: string) {
  const rows = readLedger(runDir, 'attempts') as Attempt[];
  for (const row of rows) {
    if (typeof row.commit !== 'string' || typeof row.testId !== 'string' || !Number.isSafeInteger(row.seed) ||
        !(row.order === null || Number.isSafeInteger(row.order)) ||
        row.runKey !== runKey(row.commit, row.testId, row.seed, row.order)) {
      throw new Error(`Invalid attempt at line ${row.seq}`);
    }
  }
  return rows;
}

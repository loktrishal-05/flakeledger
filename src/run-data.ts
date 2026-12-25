import { randomUUID } from 'node:crypto';
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { safePath } from './safe-path.ts';
import { loadLines, redactedJson, runKey, verifyChain, type LedgerRecord } from './ledger.ts';
import type { ManifestEntry } from './manifest.ts';
import type { AttemptResult } from './runner.ts';

interface RunManifest {
  runId: string;
  commit: string;
  dirty: boolean;
  config: { minutes: number; maxSeed?: number; sliceSeeds?: number; heartbeatSec: number; fixTimeoutSec?: number; maxTirionCalls?: number; timeoutMs: number;
    confidence?: number; detectRate?: number; maxFreshRuns?: number; sandbox?: string };
  configHash: string;
  node: string;
  platform: string;
  target?: boolean;
  origin?: string | null;
  originFingerprint?: string | null;
  sonarProjectKey?: string;
  /** Set only when the target uses something other than node:test. */
  framework?: import('./frameworks.ts').Framework;
  expectedVerdicts: { testId: string; expectedVerdict?: ManifestEntry['expectedVerdict'] }[];
  startUtc: string;
  startIst: string;
  endedAtUtc?: string;
  endedAtIst?: string;
}

export function readManifest(runDir: string): RunManifest {
  const manifest = JSON.parse(readFileSync(safePath(runDir, 'manifest.json'), 'utf8'));
  if (!Array.isArray(manifest.expectedVerdicts)) throw new Error('Missing expected verdict snapshot');
  return manifest;
}

export function writeManifest(runDir: string, manifest: RunManifest) {
  writeRunJson(safePath(runDir, 'manifest.json'), manifest);
}

export function writeRunJson(path: string, data: object) {
  const tmp = `${path}.${randomUUID()}.tmp`;
  try {
    // flush requests fsync before closing the file, prior to atomic replacement.
    writeFileSync(tmp, redactedJson(data, 2) + '\n', { flag: 'wx', flush: true });
    renameSync(tmp, path);
  } finally {
    rmSync(tmp, { force: true });
  }
}

export function ist(utc: string) {
  return new Date(Date.parse(utc) + 330 * 60_000).toISOString().replace('Z', '+05:30');
}

export function readLedger(runDir: string, name: 'attempts' | 'events' | 'effects') {
  const { records } = loadLines(safePath(runDir, `${name}.jsonl`));
  const check = verifyChain(records);
  if (!check.ok) throw new Error(`Invalid ${name} at line ${check.firstBadSeq}: ${check.reason}`);
  return records;
}

type Attempt = LedgerRecord & AttemptResult & { commit: string; runKey: string };

export function readAttempts(runDir: string) {
  return validateAttempts(readLedger(runDir, 'attempts'));
}

export function validateAttempts(records: LedgerRecord[]) {
  const rows = records as Attempt[];
  for (const row of rows) {
    if (typeof row.commit !== 'string' || typeof row.testId !== 'string' || !Number.isSafeInteger(row.seed) ||
        !(row.order === null || Number.isSafeInteger(row.order)) ||
        row.runKey !== runKey(row.commit, row.testId, row.seed, row.order)) {
      throw new Error(`Invalid attempt at line ${row.seq}`);
    }
  }
  return rows;
}

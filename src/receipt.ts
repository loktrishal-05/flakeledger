import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { safePath } from './safe-path.ts';
import type { FixTask } from './fixer.ts';
import { appendLine, recoverLedger, type LedgerRecord } from './ledger.ts';
import { writeRunJson } from './run-data.ts';
import type { Verified } from './verifier.ts';

export function buildReceipt(runId: string, task: FixTask, fix: LedgerRecord, result: Verified) {
  const { candidateSha, evidence, change } = result;
  const { failingSeeds, passingSeeds, freshSeeds, p, missProbability } = evidence;
  const hash = (value: string) => createHash('sha256').update(value).digest('hex');
  const taskId = `${task.hypothesis}-${hash(JSON.stringify([runId, task.testId])).slice(0, 12)}`;
  return {
    receiptId: hash(JSON.stringify([runId, taskId, candidateSha, failingSeeds, freshSeeds])), taskId, runId,
    roles: ['hunter', 'fixer', 'verifier', 'reporter'],
    test: { id: task.testId, file: task.file, verdict: 'intermittent', failedSeeds: failingSeeds,
      passedSeeds: passingSeeds, causeHypothesis: task.hypothesis },
    change: { branch: `fix/${taskId}`, baseSha: task.baseCommit, candidateSha, files: change.files,
      additions: change.additions, deletions: change.deletions, diffHash: fix.diffHash },
    guards: { result: 'GUARD_OK', ...change.guards },
    replay: { failingSeedsNowPass: failingSeeds.length, freshSeeds, freshPassed: freshSeeds.length, p, missProbability },
    sonar: { analysisId: null, gate: null, newIssues: null, link: null },
    tirion: { version: null, model: fix.effectiveModel ?? null, attempts: fix.attempt, durationMs: fix.durationMs ?? null,
      exit: fix.exitCode, usage: fix.usage ?? null },
    notVerified: ['SonarQube Cloud gate', 'Tests outside the replay set'], status: 'NEEDS_REVIEW',
    revert: `git revert ${candidateSha}`,
  };
}

export type Receipt = ReturnType<typeof buildReceipt>;

export function writeReceipt(runDir: string, receipt: Receipt) {
  if (!/^[a-zA-Z0-9_-]+$/.test(receipt.taskId)) throw new Error('Invalid receipt id');
  const path = safePath(runDir, 'receipts.jsonl');
  const existing = recoverLedger(path).records.find(r => r.receiptId === receipt.receiptId);
  const row = existing ?? appendLine(path, receipt);
  const dir = safePath(runDir, 'receipts');
  mkdirSync(dir, { recursive: true });
  writeRunJson(safePath(dir, `${receipt.taskId}.json`), row);
  const body = ['## UNVERIFIED: awaiting SonarQube', '', 'AI-authored by Tirion. Human review required.', '',
    `Rollback: \`${receipt.revert}\``, '', '```json', JSON.stringify(row, null, 2).replaceAll('`', '\\u0060'), '```', ''].join('\n');
  writeFileSync(safePath(dir, `${receipt.taskId}.md`), body, { flush: true });
  return body;
}

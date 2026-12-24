import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { win32 } from 'node:path';
import { safePath } from './safe-path.ts';
import type { FixTask } from './fixer.ts';
import { scrub, appendLine, recoverLedger, type LedgerRecord } from './ledger.ts';
import { readLedger, writeRunJson } from './run-data.ts';
import type { pollGate, SonarIssue } from './sonar.ts';
import type { Verified } from './verifier.ts';

function taskSlug(task: FixTask) {
  const source = task.hypothesis === 'unknown' ? win32.basename(task.file).split('.')[0] : task.hypothesis;
  return source?.toLowerCase().match(/[a-z0-9]+/g)?.join('-').slice(0, 40).replace(/-$/, '') || 'test';
}

function recordedTaskId(runDir: string, runId: string, testId: string) {
  const rows = recoverLedger(safePath(runDir, 'receipts.jsonl')).records;
  const row = rows.findLast(r => r.runId === runId && (r.test as { id?: string } | undefined)?.id === testId);
  if (!row) return;
  if (typeof row.taskId !== 'string') throw new Error('Invalid recorded task id');
  return row.taskId;
}

export function buildReceipt(runId: string, task: FixTask, fix: LedgerRecord, result: Verified, sonarProjectKey?: string, runDir?: string) {
  const { candidateSha, evidence, change } = result;
  const { failingSeeds, passingSeeds, freshSeeds, p, missProbability, assurance } = evidence;
  const hash = (value: string) => createHash('sha256').update(value).digest('hex');
  const repairs = runDir ? readLedger(runDir, 'events').filter(e =>
    e.testId === task.testId && e.action === 'sonar_repair_requested') : [];
  const issues = (repairs.at(-1)?.sonarIssues ?? []) as SonarIssue[];
  const recorded = runDir ? recordedTaskId(runDir, runId, task.testId) : undefined;
  const taskId = recorded ?? `${taskSlug(task)}-${hash(JSON.stringify([runId, task.testId])).slice(0, 12)}`;
  return {
    receiptId: hash(JSON.stringify([runId, taskId, candidateSha, failingSeeds, freshSeeds])), taskId, runId,
    roles: ['hunter', 'fixer', 'verifier', 'reporter'],
    test: { id: task.testId, file: task.file, verdict: 'intermittent', failedSeeds: failingSeeds,
      passedSeeds: passingSeeds, causeHypothesis: task.hypothesis },
    change: { branch: `fix/${taskId}`, baseSha: task.baseCommit, candidateSha, files: change.files,
      additions: change.additions, deletions: change.deletions, diffHash: fix.diffHash },
    guards: { result: 'GUARD_OK', ...change.guards },
    replay: { failingSeedsNowPass: failingSeeds.length, freshSeeds, freshPassed: freshSeeds.length, p, missProbability,
      ...(assurance && { assurance }) },
    sonar: { analysisId: null, gate: task.module || sonarProjectKey ? null : 'unknown', newIssues: null, link: null,
      issues, repairRounds: repairs.length },
    tirion: { version: null, model: fix.effectiveModel ?? null, attempts: fix.attempt, durationMs: fix.durationMs ?? null,
      exit: fix.exitCode, usage: fix.usage ?? null },
    notVerified: ['SonarQube Cloud gate', 'Tests outside the replay set',
      ...(assurance ? [`Remaining failure rates below ${(100 * assurance.maxRemainingRate).toFixed(1)}% (${100 * assurance.confidence}% confidence, assuming independent runs)`] : [])], status: 'NEEDS_REVIEW',
    // A Sonar repair is stacked on the original fix, so undo both commits.
    revert: `git revert ${repairs.length ? `${task.baseCommit}..` : ''}${candidateSha}`,
  };
}

export type Receipt = ReturnType<typeof buildReceipt>;

type Result = Awaited<ReturnType<typeof pollGate>> & { issues?: SonarIssue[] };

export function latestReceipt(runDir: string, receipt: Receipt) {
  return recoverLedger(safePath(runDir, 'receipts.jsonl')).records.findLast(r => r.receiptId === receipt.receiptId);
}

export function savedGate(runDir: string, receipt: Receipt) {
  return recordedGate(latestReceipt(runDir, receipt));
}

function recordedGate(row?: LedgerRecord) {
  const sonar = row?.sonar as Result | undefined;
  if (sonar?.gate === 'pass' || sonar?.gate === 'fail') return sonar;
}

export function writeReceipt(runDir: string, receipt: Receipt, result?: Result) {
  if (!/^[a-zA-Z0-9_-]+$/.test(receipt.taskId)) throw new Error('Invalid receipt id');
  const path = safePath(runDir, 'receipts.jsonl');
  const existing = latestReceipt(runDir, receipt);
  const saved = recordedGate(existing);
  const gate = saved ?? result;
  const passed = gate?.gate === 'pass';
  const complete = gate && gate.gate !== 'unknown';
  const updated = complete ? { ...receipt, sonar: { ...receipt.sonar, ...gate },
    status: passed ? 'READY_FOR_REVIEW' : 'NEEDS_REVIEW',
    notVerified: receipt.notVerified.filter(item => item !== 'SonarQube Cloud gate') } : receipt;
  // Render canonical ledger order on the first edit as well as after recovery.
  let row = existing;
  if (!row || (complete && !saved)) {
    appendLine(path, updated);
    row = latestReceipt(runDir, receipt)!;
  }
  const dir = safePath(runDir, 'receipts');
  mkdirSync(dir, { recursive: true });
  writeRunJson(safePath(dir, `${receipt.taskId}.json`), row);
  let title = receipt.sonar.gate === 'unknown'
    ? '## SonarQube gate: unknown (not configured for this repository)'
    : '## UNVERIFIED: awaiting SonarQube';
  if (complete) title = `## ${passed ? 'VERIFIED' : 'NEEDS_REVIEW'}: [SonarQube gate](${gate.link})`;
  const body = scrub([title, '', 'AI-authored by Tirion. Human review required.', '',
    `Rollback: \`${receipt.revert}\``, '', '```json', JSON.stringify(row, null, 2).replaceAll('`', '\\u0060'), '```', ''].join('\n'));
  writeFileSync(safePath(dir, `${receipt.taskId}.md`), body, { flush: true });
  return body;
}

import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { classify } from '../classify.ts';
import { proposeFix, type FixAttempt } from '../fixer.ts';
import { checkPatch } from '../guards.ts';
import { redactedJson } from '../ledger.ts';
import { loadManifest } from '../manifest.ts';
import { readAttempts, readLedger } from '../run-data.ts';
import { verifierTarget } from './crew.ts';

const repoDir = resolve(import.meta.dirname, '../..');

function rejection(result: FixAttempt, allowed: string[]) {
  if (result.changedFiles.some(file => !allowed.includes(file))) return 'outside-allowed-files';
  if (redactedJson({ diff: result.diff }) !== JSON.stringify({ diff: result.diff })) return 'sensitive-diff';
  return checkPatch(result).violations[0]?.rule;
}

export async function fixBatch(runDir: string, event: (action: string, fields: object) => void) {
  const rows = [...new Map(readAttempts(runDir).map(row => [row.runKey, row])).values()];
  const history = readLedger(runDir, 'events');
  const inventory = loadManifest();
  const candidates: string[] = [];
  for (const { testId, verdict, passingSeeds } of classify(rows)) {
    if (verdict !== 'intermittent') continue;
    const entry = inventory.find(item => item.testId === testId);
    if (!entry) throw new Error('Unknown fixture for repair');
    const file = testId.split('#')[0]!;
    const module = file.startsWith('fixture/stable/') ? 'fixture/stable/shipping.ts' : file.replace('.test.ts', '.ts');
    const task = { testId, file, module, hypothesis: entry.class, baseCommit: rows[0]!.commit };
    const failingSeeds = rows.filter(row => row.testId === testId && row.outcome === 'fail')
      .map(({ seed, outputTail }) => ({ seed, outputTail }));
    // A reservation without a result is ambiguous after a crash. Never spend it twice.
    const last = history.findLast(e => e.testId === testId && (e.action === 'fix_started' || e.action === 'fix_finished'));
    if (last?.state === 'PATCHED' && typeof last.diffHash === 'string') candidates.push(last.diffHash);
    if (last && last.state !== 'REJECTED_BY_GUARD') continue;
    let guardRule = typeof last?.guardRule === 'string' ? last.guardRule : undefined;
    for (let attempt = Number(last?.attempt ?? 0) + 1; attempt <= 3; attempt++) {
      const fields = { role: 'fixer', testId, attempt };
      if (attempt > 1) event('handoff', { ...fields, role: 'verifier', from: 'verifier', to: 'fixer', guardRule });
      event('fix_started', { ...fields, state: 'PATCHING' });
      let result: FixAttempt;
      try {
        result = await proposeFix({ repoDir, task, attempt, timeoutSec: 300,
          evidence: { passingSeeds, failingSeeds, previous: guardRule ? { guardRule } : undefined } });
      } catch {
        event('fix_finished', { ...fields, state: 'ERROR', error: 'Fixer execution failed' });
        break;
      }
      const { branch, exitCode, retried, status, sessionId, usage, diffHash } = result;
      const details = { ...fields, branch, exitCode, retried, status, sessionId, usage, diffHash };
      if (status !== 'ok') {
        event('fix_finished', { ...details, state: 'ERROR' });
        break;
      }
      // Preflight only. The Verifier still needs to apply the diff in a clean checkout and replay it.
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

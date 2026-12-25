import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { failureInterval } from './evidence.ts';
import { diagnostic, recoverLedger } from './ledger.ts';
import type { Receipt } from './receipt.ts';
import { readAttempts, readLedger, readManifest } from './run-data.ts';
import { safePath } from './safe-path.ts';
import { verifyRun } from './verify-run.ts';

const sha = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');

/** One portable file per verified repair. Built only from ledgers that pass verify-run, so anyone holding the run can rebuild it. */
export function passports(runDir: string, patch?: string) {
  const audit = verifyRun(runDir);
  if (!audit.ok) throw new Error(`No passport for a run that fails its audit: ${audit.summary}`);
  const manifest = readManifest(runDir);
  const events = readLedger(runDir, 'events');
  const attempts = readAttempts(runDir);
  const receipts = new Map(recoverLedger(safePath(runDir, 'receipts.jsonl')).records.map(row => [row.taskId, row as unknown as Receipt]));
  const issued = [...receipts.values()].map(receipt => {
    const { test, change, replay, guards, tirion } = receipt;
    const rows = attempts.filter(row => row.testId === test.id && row.outcome !== 'error');
    const failures = rows.filter(row => row.outcome === 'fail').length;
    const samples = events.filter(event => event.action === 'verification_sample' && event.testId === test.id && event.diffHash === change.diffHash);
    const count = (stage: string, outcome: string) =>
      samples.filter(event => event.stage === stage && (event.sample as { outcome: string }).outcome === outcome).length;
    const fixes = events.filter(event => event.action === 'fix_finished' && event.testId === test.id);
    const costs = fixes.map(event => (event.usage as Record<string, number> | null)?.estimated_cost_usd);
    const body = {
      schema: 'flakeledger-passport/1', runId: receipt.runId, receiptId: receipt.receiptId, status: receipt.status,
      test: { id: test.id, framework: manifest.framework ?? 'node', baseSha: change.baseSha },
      observed: { failures, runs: rows.length, rate: failures / rows.length, interval95: failureInterval(failures, rows.length) },
      patch: { diffHash: change.diffHash, files: change.files, additions: change.additions, deletions: change.deletions,
        text: patch !== undefined && sha(patch) === change.diffHash ? patch : null },
      guards,
      proof: { baseFailedAgain: count('base', 'fail'), baseRuns: count('base', 'fail') + count('base', 'pass'),
        patchedPassed: count('replay', 'pass'), patchedFailed: count('replay', 'fail'), freshRuns: replay.freshPassed, assurance: replay.assurance ?? null },
      agent: { name: 'Tirion', model: tirion.model, calls: fixes.length,
        shellSandboxed: fixes.every(event => typeof event.shellSandboxed === 'boolean') ? fixes.every(event => event.shellSandboxed) : null,
        estimatedCostUsd: costs.length && costs.every(Number.isFinite) ? costs.reduce((total: number, usd) => total + usd!, 0) : null },
      testsRanIn: manifest.config?.sandbox ? `Docker ${manifest.config.sandbox}` : 'host',
      notVerified: receipt.notVerified, revert: receipt.revert,
      ledgers: Object.fromEntries(['attempts', 'events', 'receipts'].map(name => [name, sha(readFileSync(safePath(runDir, `${name}.jsonl`)))])),
    };
    return { ...body, passportHash: sha(JSON.stringify(body)) };
  });
  if (patch !== undefined && !issued.some(item => item.patch.text !== null)) throw new Error('The patch does not match any repair in this run');
  return issued;
}

export function passportCommand(cwd: string, argv: string[]) {
  const { values } = parseArgs({ args: argv, options: { 'run-dir': { type: 'string' }, patch: { type: 'string' }, out: { type: 'string' }, check: { type: 'string' } } });
  if (!values['run-dir'] || (values.out && values.check)) throw new RangeError('Usage: flakeledger passport --run-dir runs/<id> [--patch file] [--out file | --check file]');
  const read = (path: string) => readFileSync(resolve(cwd, path), 'utf8');
  const issued = passports(safePath(cwd, values['run-dir']), values.patch === undefined ? undefined : read(values.patch));
  if (values.check) {
    const same = isDeepStrictEqual(JSON.parse(read(values.check)), JSON.parse(JSON.stringify(issued)));
    console.log(same ? `PASS ${issued.length} passport(s) match the ledgers` : 'FAIL the passport does not match the ledgers');
    return same ? 0 : 1;
  }
  const text = `${JSON.stringify(issued, null, 2)}\n`;
  if (!values.out) console.log(text.trimEnd());
  else {
    writeFileSync(resolve(cwd, values.out), text, { flag: 'wx' });
    console.log(diagnostic(`Wrote ${issued.length} passport(s) to ${values.out}`));
  }
  return 0;
}

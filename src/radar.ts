import { existsSync, readdirSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { fingerprint, normalizeFailure } from './fingerprint.ts';
import { redactedJson, diagnostic } from './ledger.ts';
import { readAttempts, readLedger, readManifest } from './run-data.ts';
import { safePath } from './safe-path.ts';

interface Sighting { run: string; startUtc: string; commit: string; failures: number }

/** Links failures across nights. Reads ledgers only; unreadable runs are reported, not skipped in silence. */
export function radar(cwd: string, roots: string[]) {
  const failures = new Map<string, { id: string; testId: string; failure: string; seen: Sighting[] }>();
  const fixes = new Map<string, { run: string; startUtc: string; candidateSha: string }[]>();
  const unreadable: string[] = [];
  let runs = 0;
  for (const root of roots) {
    const base = safePath(cwd, root);
    if (!existsSync(base)) continue;
    for (const entry of readdirSync(base, { withFileTypes: true })) {
      if (!entry.isDirectory() || !existsSync(safePath(base, `${entry.name}/manifest.json`))) continue;
      const run = `${root}/${entry.name}`;
      try {
        const dir = safePath(base, entry.name);
        const { startUtc, commit, origin } = readManifest(dir);
        if (typeof startUtc !== 'string' || typeof commit !== 'string') throw new Error('Invalid manifest');
        const attempts = readAttempts(dir);
        const events = readLedger(dir, 'events');
        // The same path in two projects is not the same test.
        const scope = (testId: string) => JSON.stringify([origin ?? '', testId]);
        for (const row of attempts) {
          if (row.outcome !== 'fail') continue;
          const id = fingerprint(scope(row.testId), row.outputTail);
          const item = failures.get(id) ?? { id, testId: row.testId, failure: normalizeFailure(row.outputTail).slice(0, 160), seen: [] };
          const last = item.seen.at(-1);
          if (last?.run === run) last.failures++;
          else item.seen.push({ run, startUtc, commit, failures: 1 });
          failures.set(id, item);
          fixes.set(id, fixes.get(id) ?? []);
        }
        for (const event of events) {
          if (event.action !== 'verification_finished' || event.verdict !== 'REPLAY_OK') continue;
          const candidateSha = String((event.result as { candidateSha?: string } | undefined)?.candidateSha);
          const ids = new Set(attempts.filter(row => row.testId === event.testId && row.outcome === 'fail')
            .map(row => fingerprint(scope(row.testId), row.outputTail)));
          for (const id of ids) fixes.get(id)!.push({ run, startUtc, candidateSha });
        }
        runs++;
      } catch {
        unreadable.push(run);
      }
    }
  }
  const rows = [...failures.values()].map(item => {
    const seen = item.seen.toSorted((a, b) => a.startUtc.localeCompare(b.startUtc));
    const verified = fixes.get(item.id)!.toSorted((a, b) => a.startUtc.localeCompare(b.startUtc))[0];
    const after = verified ? seen.filter(s => s.startUtc > verified.startUtc) : [];
    const state = after.length ? 'returned' : verified ? 'fix_verified' : seen.length > 1 ? 'recurring' : 'seen_once';
    return { ...item, seen, state, verifiedIn: verified?.run ?? null, returnedIn: after.map(s => s.run) };
  });
  const rank = ['returned', 'recurring', 'seen_once', 'fix_verified'];
  rows.sort((a, b) => rank.indexOf(a.state) - rank.indexOf(b.state) || b.seen.length - a.seen.length || a.id.localeCompare(b.id));
  return { runs, unreadable, failures: rows };
}

export function radarCommand(cwd: string, argv: string[]) {
  const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: { json: { type: 'boolean' } } });
  const result = radar(cwd, positionals.length ? positionals : ['runs']);
  if (values.json) {
    console.log(redactedJson(result, 2));
    return 0;
  }
  console.log(`${result.failures.length} distinct failure(s) across ${result.runs} run(s)`);
  for (const { id, testId, failure, seen, state, verifiedIn, returnedIn } of result.failures) {
    const total = seen.reduce((sum, s) => sum + s.failures, 0);
    console.log('');
    for (const line of [`${state.toUpperCase()} ${id}  ${testId}`, `  ${failure}`,
      `  ${total} failure(s) in ${seen.length} run(s), last ${seen.at(-1)!.run}`]) console.log(diagnostic(line));
    // A verified candidate may never have been merged, so do not call this a regression.
    if (returnedIn.length) console.log(diagnostic(`  Failed again in ${returnedIn.join(', ')} after a fix was verified in ${verifiedIn}. Check that the fix was merged before that run.`));
  }
  if (result.unreadable.length) console.log(diagnostic(`Could not read: ${result.unreadable.join(', ')}`));
  return 0;
}

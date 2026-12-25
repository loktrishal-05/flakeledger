import { existsSync, readdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { css, escapeText as html } from './dashboard.ts';
import { diagnostic } from './ledger.ts';
import { passports } from './passport.ts';
import { ist, readAttempts, readManifest } from './run-data.ts';
import { safePath } from './safe-path.ts';
import { verifyRun } from './verify-run.ts';

const percent = (value: number) => `${(100 * value).toFixed(1)}%`;

/** Every run in a folder on one offline page. A run that fails its audit is listed, but none of its repairs are. */
export function overview(cwd: string, root: string) {
  const base = safePath(cwd, root);
  const runs = readdirSync(base, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && existsSync(safePath(base, `${entry.name}/manifest.json`)))
    .map(({ name }) => {
      const dir = safePath(base, name);
      const ok = verifyRun(dir).ok;
      try {
        const { startUtc, framework = 'node', config } = readManifest(dir);
        const outcomes = readAttempts(dir).map(row => row.outcome);
        const count = (outcome: string) => outcomes.filter(value => value === outcome).length;
        return { name, ok, startUtc: String(startUtc), framework, sandbox: config?.sandbox, pass: count('pass'), fail: count('fail'), error: count('error'),
          repairs: ok ? passports(dir) : [] };
      } catch {
        return { name, ok: false, startUtc: '', framework: 'unreadable', sandbox: undefined, pass: 0, fail: 0, error: 0, repairs: [] };
      }
    }).sort((a, b) => b.startUtc.localeCompare(a.startUtc) || a.name.localeCompare(b.name));
  const repairs = runs.flatMap(run => run.repairs.map(repair => ({ run: run.name, ...repair })));
  const costs = repairs.flatMap(({ agent }) => agent.estimatedCostUsd ?? []);
  const tiles = [['Runs', `${runs.filter(run => run.ok).length} of ${runs.length} pass their audit`],
    ['Verified repairs', `${repairs.length}, covering ${new Set(repairs.map(({ test }) => test.id)).size} different tests. A person reviews and merges.`],
    ['Clean replays', `${repairs.reduce((sum, { proof }) => sum + proof.patchedPassed, 0)} passed, across all of these repairs`],
    ['Tirion estimate', costs.length ? `$${costs.reduce((sum, usd) => sum + usd, 0).toFixed(2)} at list prices, recorded for ${costs.length} of ${repairs.length} repairs` : 'Not recorded']];
  const page = `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>FlakeLedger · All runs</title><style>${css}</style>
<header><b>FlakeLedger</b><h1>All runs</h1><p>Built from the ledgers in ${html(root)}. Models propose; code and execution decide.</p></header>
<section>${tiles.map(([name, text]) => `<article><strong>${name}</strong>${html(text)}</article>`).join('\n')}</section>
<h2>Verified repairs</h2><div><table><thead><tr><th>Test</th><th>Run</th><th>Failed before</th><th>Original, checked again</th><th>Replays after repair</th><th>Failure rates ruled out</th><th>Tests ran in</th><th>Status</th></tr></thead>
<tbody>${repairs.map(({ run, test, observed, proof, testsRanIn, status }) => `<tr><th>${html(test.id)}</th><td>${html(run)}</td><td>${observed.failures} of ${observed.runs}</td><td>failed ${proof.baseFailedAgain} of ${proof.baseRuns}</td><td>${proof.patchedPassed} passed, ${proof.patchedFailed} failed</td><td>${proof.assurance ? `above ${percent(proof.assurance.maxRemainingRate)}` : '—'}</td><td>${html(testsRanIn)}</td><td>${html(status)}</td></tr>`).join('\n')}</tbody></table></div>
<h2>Runs</h2><div><table><thead><tr><th>Run</th><th>Started (IST)</th><th>Framework</th><th>Pass</th><th>Fail</th><th>Error</th><th>Audit</th></tr></thead>
<tbody>${runs.map(run => `<tr><th>${html(run.name)}</th><td>${run.startUtc ? html(ist(run.startUtc)) : '—'}</td><td>${html(run.framework)}${run.sandbox ? ' in Docker' : ''}</td><td>${run.pass}</td><td>${run.fail}</td><td>${run.error}</td><td>${run.ok ? 'PASS' : 'FAIL'}</td></tr>`).join('\n')}</tbody></table></div>
</html>\n`;
  return { runs: runs.length, repairs: repairs.length, page };
}

export function overviewCommand(cwd: string, argv: string[]) {
  const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: { out: { type: 'string' } } });
  if (!values.out || positionals.length > 1) throw new RangeError('Usage: flakeledger dashboard [runs-dir] --out file.html');
  const { runs, repairs, page } = overview(cwd, positionals[0] ?? 'runs');
  writeFileSync(resolve(cwd, values.out), page);
  console.log(diagnostic(`Wrote ${runs} run(s) and ${repairs} verified repair(s) to ${values.out}`));
  return 0;
}

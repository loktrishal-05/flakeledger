import { spawnSync } from 'node:child_process';
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { cleanupTemp } from '../src/cleanup.ts';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { classify } from '../src/classify.ts';
import { resolveExecutable } from '../src/exec-path.ts';
import { loadLines, scrub } from '../src/ledger.ts';
import { loadManifest } from '../src/manifest.ts';
import { readAttempts, readLedger } from '../src/run-data.ts';
import { safePath } from '../src/safe-path.ts';
import { gateStatus } from '../src/sonar.ts';
import { verifyRun } from '../src/verify-run.ts';

type Row = Record<string, unknown>;
const fields = ['testId', 'commit', 'seed', 'order', 'startedAt', 'endedAt', 'outcome'];

export function invalidFields(row: Row) {
  return fields.filter(field => {
    const value = row[field];
    if (field === 'order' && value === null) return false;
    if (field === 'order' || field === 'seed') return !Number.isSafeInteger(value);
    if (typeof value !== 'string' || !value.trim()) return true;
    if (field === 'outcome') return !['pass', 'fail', 'error'].includes(value);
    return field.endsWith('At') && !Number.isFinite(Date.parse(value));
  });
}

export function determinism(rows: Row[]) {
  const groups = Map.groupBy(rows, row => JSON.stringify([row.testId, row.seed, row.order]));
  const conflicts: string[] = [];
  let repeated = 0;
  for (const [key, group] of groups) {
    if (group.length > 1) repeated++;
    const outcomes = new Set(group.map(row => row.outcome));
    if (outcomes.size > 1) conflicts.push(`${key}: ${[...outcomes].join(', ')}`);
  }
  return { groups: groups.size, repeated, conflicts };
}

class CheckFailure extends Error {}

function check(ok: boolean, message: string): asserts ok {
  if (!ok) throw new CheckFailure(message);
}

export function checkDemoVideo(readme: string) {
  const demo = readme.split(/\r?\n/).find(line => line.startsWith('**Demo video:**')) ?? '';
  check(!readme.includes('add the unlisted YouTube link here') &&
    /(?:^|[\s(<])https?:\/\/(?:www\.|m\.)?(?:youtube\.com|youtu\.be)\/[^\s)>]+/i.test(demo),
    'demo video link not yet added to README');
}

type Log = (line: string) => void;
const cli = 'bin/flakeledger.ts';
function node(log: Log, args: string[], killed = false) {
  log(`node ${args.join(' ')}`);
  const result = spawnSync(resolveExecutable(process.execPath), args, { encoding: 'utf8' });
  log(`exit: ${result.signal ?? result.status}`);
  check(!result.error && (killed ? result.status !== 0 : result.status === 0), 'Unexpected process result');
  return result.stdout;
}

function tests(log: Log, files: string[], names: string[]) {
  const tap = node(log, ['--test', '--test-reporter=tap', ...files]).split(/\r?\n/);
  for (const name of names) {
    const line = tap.find(line => /^ok \d+ - /.test(line) && line.endsWith(` - ${name}`));
    check(!!line, `No passing result for ${name}`);
    log(line);
  }
}

function counts(dir: string, seeds: number) {
  const rows = readAttempts(dir);
  const results = classify(rows);
  check(results.length === loadManifest().length && results.every(r => !r.error && r.pass + r.fail === seeds),
    'Incomplete fixture or runner errors');
  check(new Set(rows.map(row => `${row.testId}:${row.seed}`)).size === rows.length &&
    rows.every(row => row.seed >= 1 && row.seed <= seeds), 'Missing or repeated seed');
  return results;
}

const tenSeeds = [cli, 'run', '--minutes', '5', '--no-fix', '--max-seed', '10', '--run-dir'];

function recovery(log: Log, dir: string, baseline: string) {
  log(`Uninterrupted comparison: ${baseline} (item 2)`);
  node(log, ['--import', './scripts/exit-sentinel.ts', ...tenSeeds, dir, '--chaos-kill-after', '5'], true);
  const before = readAttempts(dir);
  check(before.length === 5 && !existsSync(`${dir}/.exit-marker`), 'Expected forced kill after five attempts');
  node(log, [cli, 'resume', '--no-fix', '--max-seed', '10', '--run-dir', dir]);
  const rows = readAttempts(dir);
  const duplicates = rows.length - new Set(rows.map(row => row.runKey)).size;
  const events = readLedger(dir, 'events');
  const equal = isDeepStrictEqual(counts(dir, 10), counts(baseline, 10));
  log(`Duplicate runKeys: ${duplicates}; verdict counts and seeds equal: ${equal} (${rows.length} attempts)`);
  check(!duplicates && equal && isDeepStrictEqual(rows.slice(0, 5), before) &&
    events.some(e => e.action === 'recovery' && e.completedRunKeys === 5) && events.at(-1)?.action === 'shift_finished',
    'Recovery mismatch');
}

function tailProbe(log: Log, fixture: string, copy: string) {
  log(`Copy ${fixture} to ${copy}; append truncated JSON to attempts.jsonl`);
  const before = counts(fixture, 20);
  cpSync(fixture, copy, { recursive: true });
  const file = `${copy}/attempts.jsonl`;
  appendFileSync(file, '{"seq":');
  check(loadLines(file).droppedTail, 'Expected a partial line');
  node(log, [cli, 'resume', '--no-fix', '--run-dir', copy]);
  check(!loadLines(file).droppedTail && isDeepStrictEqual(before, counts(copy, 20)), 'Tail recovery mismatch');
  log('Partial line removed; verdicts unchanged');
}

function grep(log: Log, pattern: string, path: string) {
  log(`git grep -IlE '${pattern}' -- ${path}`);
  const result = spawnSync(resolveExecutable('git'), ['grep', '-IlE', pattern, '--', path], { encoding: 'utf8' });
  check(!result.error && (result.status === 0 || result.status === 1), 'Scan unavailable');
  log(`Matching tracked files: ${result.stdout.split('\n').filter(Boolean).length} (contents withheld)`);
}

function audit(log: Log, dirs: string[], official = false) {
  const results = dirs.map(dir => {
    log(`src/verify-run.ts: verifyRun(${dir}, { official: ${official} })`);
    const result = verifyRun(dir, { official });
    log(result.summary);
    return result.ok;
  });
  check(results.every(Boolean), 'Verification failed');
}

function pathArg(path: string) {
  check(/^runs\/[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(path) && !path.endsWith('.'), 'Expected runs/<name>');
  safePath(process.cwd(), path);
  return path;
}

async function main() {
  const { values } = parseArgs({ options: { 'evidence-run': { type: 'string' }, out: { type: 'string' } } });
  const now = new Date().toISOString();
  const out = pathArg(values.out ?? `runs/acceptance-${now.slice(0, 10)}.md`);
  const evidence = values['evidence-run'] === undefined ? undefined : pathArg(values['evidence-run']);
  check(out.endsWith('.md') && out !== evidence, 'Expected a separate Markdown output');
  mkdirSync(safePath(process.cwd(), 'runs'), { recursive: true });
  const root = mkdtempSync('runs/acceptance-').replaceAll('\\', '/');
  const fixture = `${root}/fixture`;
  const baseline = `${root}/baseline`;
  const dirs = evidence ? [fixture, evidence] : [fixture];
  const report = [`# Acceptance — ${now}`];
  function item(title: string, run: (log: Log) => void, status = 'PASS') {
    const lines: string[] = [];
    try {
      run(line => lines.push(line));
    } catch (error) {
      lines.push(error instanceof CheckFailure ? error.message : 'Check failed: could not read or validate evidence');
      status = 'FAIL';
    }
    if (status === 'FAIL') process.exitCode = 1;
    report.push(`## ${report.length}. ${title} — ${status}\n\n\`\`\`text\n${lines.join('\n')}\n\`\`\``);
    console.log(`${title}: ${status}`);
  }
  try {
    item('Fixture', log => {
      node(log, [cli, 'run', '--no-fix', '--max-seed', '20', '--minutes', '5', '--run-dir', fixture]);
      const results = counts(fixture, 20);
      log('fixture/MANIFEST.json | expected | observed | pass/fail/error');
      for (const row of results) {
        const expected = loadManifest().find(entry => entry.testId === row.testId)?.expectedVerdict;
        log(`${row.testId} | ${expected} | ${row.verdict} | ${row.pass}/${row.fail}/${row.error}`);
      }
      check(loadManifest().every(e => results.some(r => r.testId === e.testId && r.verdict === e.expectedVerdict)), 'Manifest mismatch');
    });
    const sources = dirs.map(dir => `${dir}/attempts.jsonl`).join(', ');
    item('Determinism', log => {
      // Reuse the recovery baseline so even without external evidence we observe repeats.
      node(log, [...tenSeeds, baseline]);
      log(`${sources}, ${baseline}/attempts.jsonl by (testId, seed, order)`);
      const { groups, repeated, conflicts } = determinism([...dirs, baseline].flatMap(dir => {
        const rows = readAttempts(dir);
        check(rows.length > 0 && rows.every(row => !invalidFields(row).includes('outcome')), 'Missing observations');
        return rows;
      }));
      log(`${groups} groups (${repeated} repeated); ${conflicts.length} conflicts`);
      conflicts.forEach(log);
      check(!conflicts.length, 'Conflicting outcomes');
      check(repeated >= 10 * loadManifest().length, 'Insufficient repeated groups');
    });
    item('Field completeness', log => {
      log(`${sources}: ${fields.join(', ')}`);
      for (const dir of dirs) {
        const { records, droppedTail } = loadLines(safePath(dir, 'attempts.jsonl'));
        log(`${dir}: ${records.length} rows`);
        check(records.length > 0 && !droppedTail, 'Empty or truncated ledger');
        for (const row of records) {
          const bad = invalidFields(row);
          check(!bad.length, `Invalid fields at ${row.seq}: ${bad.join(', ')}`);
        }
      }
    });
    item('Verdict rules', log => tests(log, ['test/classify.test.ts', 'test/runner.test.ts'], [
      'classifies each test independently, excluding errors from the observed rate',
      'a timeout marks every test in the file as error, not fail',
      'missing results, corrupted records, and crashes are not test failures',
    ]));
    item('Kill/restart', log => recovery(log, `${root}/restart`, baseline));
    item('Half-written last line', log => tailProbe(log, fixture, `${root}/tail`));
    item('Branch / no auto-merge', log => {
      log('Review src/publisher.ts, patch branch and main history; literal scan only.');
      grep(log, 'pr merge', 'src/');
    }, 'MANUAL');
    item('NEEDS_REVIEW', log => tests(log, ['test/verifier.test.ts', 'test/recovery.test.ts'], [
      'stale seed, moved base, runner error and failed replay cannot publish',
      'a real PATCHING kill spends the reservation and resume cleans up before attempt two',
      'draft gate ERROR: persist the decision once, reconcile edits and reject changed heads',
    ]));
    item('Report recount', log => audit(log, dirs));
    if (evidence) item('Six-hour run', log => audit(log, [evidence], true));
    else item('Six-hour run', log => log('PENDING: supply --evidence-run runs/<id>'), 'MANUAL');
    const gate = await gateStatus({ branch: 'main', publicOnly: true });
    item('Main gate', log => {
      log('GET https://sonarcloud.io/api/qualitygates/project_status?projectKey=loktrishal-05_flakeledger&branch=main');
      log(`Status: ${gate}; manually confirm gate configuration unchanged.`);
      check(gate !== 'fail', 'Gate failed');
    }, gate === 'unknown' ? 'MANUAL' : 'PASS');
    item('No secrets', log => {
      log('Review history via .github/workflows/ci.yml (secrets job, gitleaks).');
      grep(log, 'ghp_|github_pat_|AKIA|xox|-----BEGIN', '.');
    }, 'MANUAL');
    item('Demo video link', log => {
      checkDemoVideo(readFileSync('README.md', 'utf8'));
      log('README.md links to YouTube.');
    });
    item('Demo video', log => log('ACCEPTANCE.md: verify ≤3 minutes, Tirion, agents and restart.'), 'MANUAL');
    const draft = `${root}/report.md`;
    writeFileSync(draft, scrub(report.join('\n\n')) + '\n', { flag: 'wx' });
    renameSync(draft, out);
    console.log(out);
  } finally {
    await cleanupTemp(root);
  }
}

if (import.meta.main) await main();

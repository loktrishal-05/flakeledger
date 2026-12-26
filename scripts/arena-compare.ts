// Runs the same benchmark on two FlakeLedger versions, one cell at a time. Rules: benchmarks-v3/RULES.md
// node scripts/arena-compare.ts --v1 <checkout> --work <dir> --out <dir> [--summary-only]
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { environment } from '../src/omega/tirion.ts';
import { resolveExecutable } from '../src/exec-path.ts';
import { execFileSync } from 'node:child_process';
import { git } from '../src/fixer.ts';
import { appendLine, loadLines, recoverLedger, verifyChain, type LedgerRecord } from '../src/ledger.ts';
import { repairTask } from '../src/omega/fix-batch.ts';
import { acquireLock } from '../src/run-lock.ts';
import { targets } from './arena-protocol.ts';
import { agents, canonicalDir, prepare, preflight, requirePreflight, type Agent } from './arena-agents.ts';
import { baseline, play, product, type Cell, type Options } from './arena.ts';

export const arms = ['bare', 'v1', 'v2'] as const;
export const runs = 3;
export const timeoutSec = 600;
const pauseMs = 15 * 60_000;

/** Every agent, test and arm meets early and late positions, and V1 and V2 always run back to back. */
export function schedule(selected: Agent[] = [...agents], repetitions = runs) {
  return Array.from({ length: repetitions }, (_, r) => targets.flatMap(({ testId }, t) => selected.flatMap((_, a) => {
    const agent = selected[(a + t + r) % selected.length]!;
    return arms.map((_, i) => ({ agent, arm: arms[(i + a + t + r) % arms.length]!, testId, run: r + 1 }));
  }))).flat();
}

/** One repository per sample, outside FlakeLedger, so a correct fix breaks no other test. */
export function sampleRepo(work: string, testId: string) {
  const file = testId.split('#')[0]!;
  const dir = join(work, file.split('/').at(-1)!.replace('.test.ts', ''));
  const module = file.replace('.test.ts', '.ts');
  const date = '2026-01-01T00:00:00Z';
  const run = (...args: string[]) => execFileSync(resolveExecutable('git'), ['-c', 'user.name=arena', '-c', 'user.email=arena@localhost', ...args],
    { cwd: dir, env: { ...environment(), GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date }, encoding: 'utf8' }).trim();
  if (!existsSync(join(dir, '.git'))) {
    mkdirSync(dir, { recursive: true });
    for (const path of [file, module, 'fixture/rng.ts']) cpSync(path, join(dir, path));
    const { compilerOptions } = JSON.parse(readFileSync('tsconfig.json', 'utf8'));
    writeFileSync(join(dir, 'tsconfig.json'), JSON.stringify({ compilerOptions, include: ['fixture'] }, null, 2) + '\n');
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'sample', private: true, type: 'module',
      scripts: { test: `node --test ${file}`, typecheck: 'tsc --noEmit' } }, null, 2) + '\n');
    writeFileSync(join(dir, '.gitignore'), 'node_modules/\n.flakeledger/\n');
    // A real copy: a link would lead an agent's sandbox outside the sample.
    for (const name of ['typescript', '@typescript', '@types', 'undici-types', '.bin']) {
      if (existsSync(join('node_modules', name))) cpSync(join('node_modules', name), join(dir, 'node_modules', name), { recursive: true, verbatimSymlinks: true });
    }
    run('init', '-q');
    run('config', 'core.autocrlf', 'false');
    run('add', '-A');
    run('commit', '-qm', 'Sample');
  }
  return { dir: canonicalDir(dir), baseCommit: run('rev-parse', 'HEAD') };
}

/** Load the code under test from another checkout. */
export async function load(root: string): Promise<typeof product> {
  const from = (path: string) => import(pathToFileURL(join(resolve(root), path)).href);
  const [{ proposeFix }, { rejection, retryEvidence, retryableExit }, { verify }] =
    await Promise.all([from('src/fixer.ts'), from('src/omega/fix-batch.ts'), from('src/verifier.ts')]);
  return { proposeFix, rejection, retryEvidence, retryableExit, verify };
}

// The benchmark's own setup can fail before the agent starts. That says nothing about the agent, so the cell starts again,
// at most twice. After that it counts as not verified.
const finished = (cell: LedgerRecord[]) => {
  // A run without internet is void whatever its result was. Only what came after it counts.
  const ends = cell.slice(cell.findLastIndex(r => r.action === 'cell_void') + 1).filter(r => r.action === 'cell_finished');
  return ends.length > 2 || ends.some(r => r.verdict !== 'HARNESS_ERROR');
};

const online = async () => {
  for (const wait of [0, 10_000]) {
    await delay(wait);
    try { await fetch('https://github.com', { method: 'HEAD', signal: AbortSignal.timeout(10_000) }); return true; } catch { /* ask once more */ }
  }
  return false;
};

/** Returns a function that says whether the computer slept since. Timers stop during sleep, so a tick then comes late. */
export function sleepWatch(now = Date.now, every = 5000, gap = 60_000) {
  let last = now(), slept = false;
  const tick = () => { slept ||= now() - last > gap; last = now(); };
  const timer = setInterval(tick, every).unref();
  return () => { clearInterval(timer); tick(); return slept; };
}

type Compare = { v1: string; work: string; out: string; selected?: Agent[]; configure?: typeof prepare; runner?: Options['runner']; wait?: (ms: number) => Promise<unknown>; repetitions?: number; internet?: () => Promise<boolean> };

export async function compare({ v1, work, out, selected = [...agents], configure = prepare, runner, wait = delay, repetitions = runs, internet = online }: Compare) {
  const file = join(out, 'results.jsonl');
  const head = async (dir: string) => (await git(dir, 'rev-parse', 'HEAD')).trim();
  const commits = { v1: await head(v1), v2: await head('.') };
  const products = { v1: await load(v1), v2: product, bare: product };
  const { records } = recoverLedger(file);
  const config = { action: 'protocol', name: 'arena-compare', version: 1, commits, selected, runs: repetitions, timeoutSec };
  if (!records.length) appendLine(file, config);
  else for (const [key, value] of Object.entries(config)) {
    if (JSON.stringify(records[0]![key]) !== JSON.stringify(value)) throw new Error('Benchmark rules changed; choose a new --out');
  }
  const repos = new Map(targets.map(({ testId }) => [testId, sampleRepo(work, testId)]));
  const evidence = new Map<string, Awaited<ReturnType<typeof baseline>>>();
  const base = { out, timeoutSec, selected, runner };
  for (const { testId } of targets) {
    const { dir, baseCommit } = repos.get(testId)!;
    evidence.set(testId, await baseline({ ...base, repoDir: dir }, repairTask(testId, baseCommit), records));
  }
  const workers = new Map<Agent, Awaited<ReturnType<typeof prepare>>>();
  for (const agent of selected) {
    const worker = await configure(agent, repos.get(targets[0]!.testId)!.dir);
    const saved = records.findLast(r => r.action === 'version' && r.agent === agent);
    if (saved && saved.version !== worker.version) throw new Error(`${agent} changed from ${saved.version} to ${worker.version}`);
    if (!saved) appendLine(file, { action: 'version', agent, version: worker.version });
    workers.set(agent, worker);
  }
  const blocked = new Map<Agent, number>();
  // Prove that an agent can edit a file before its first cell. A limited agent is asked again later.
  const ready = async (agent: Agent) => {
    const dir = join(out, 'preflight', agent);
    try { return requirePreflight(dir, [agent], commits.v2); } catch { /* not proved yet */ }
    try { await preflight([agent], dir, configure); return true; } catch { return false; }
  };
  let left = schedule(selected, repetitions);
  while (left.length) {
    // An agent at its usage limit is set aside. The others carry on in the planned order.
    const plan = left.find(c => (blocked.get(c.agent) ?? 0) <= Date.now());
    if (!plan) {
      await wait(pauseMs);
      blocked.clear();
      continue;
    }
    // Three good answers in a row: a run on a failing connection would only use up the agent's limit and be void.
    while (!(await internet() && await internet() && await internet())) await wait(60_000);
    if (!await ready(plan.agent)) { blocked.set(plan.agent, Date.now() + pauseMs); continue; }
    const { dir, baseCommit } = repos.get(plan.testId)!;
    const cell: Cell = { ...plan, baseCommit };
    const same = (r: LedgerRecord) => r.agent === cell.agent && r.arm === cell.arm && r.testId === cell.testId && r.run === cell.run;
    const past = loadLines(file).records.filter(same);
    if (!finished(past)) {
      // Cut off from outside before any result was known, so starting it again cannot favour either side.
      if (past.length && !['cell_paused', 'cell_finished', 'cell_void'].includes(String(past.at(-1)!.action))) appendLine(file, { action: 'cell_interrupted', ...cell });
      // An agent's background server can hold the last folder open, so every start gets a folder of its own.
      const starts = past.filter(r => r.action === 'cell_started').length;
      if (starts) cell.start = starts + 1;
      appendLine(file, { action: 'cell_started', ...cell });
      let offline = false;
      const awake = sleepWatch();
      const watch = setInterval(() => void internet().then(ok => { offline ||= !ok; }), 30_000);
      const result = await play({ ...base, repoDir: dir, product: products[plan.arm] }, cell, evidence.get(cell.testId)!, workers.get(cell.agent)!, async () => {}).finally(() => clearInterval(watch));
      const slept = awake();
      offline ||= !await internet();
      if (loadLines(file).records.findLast(r => same(r) && r.action === 'attempt')?.limited) {
        appendLine(file, { action: 'cell_paused', ...cell, reason: 'usage limit' });
        blocked.set(cell.agent, Date.now() + pauseMs);
        continue;
      }
      appendLine(file, { action: 'cell_finished', ...cell, ...result });
      if (offline || slept) appendLine(file, { action: 'cell_void', ...cell, reason: slept ? 'the laptop slept' : 'no internet' });
      if (!finished(loadLines(file).records.filter(same))) continue;
    }
    left = left.filter(c => c !== plan);
  }
  summarize(out);
}

// Wilson 95% interval.
export function interval(ok: number, n: number) {
  const z = 1.96, p = ok / n, d = 1 + z * z / n, mid = (p + z * z / (2 * n)) / d;
  const half = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d;
  return [Math.max(0, mid - half), Math.min(1, mid + half)] as const;
}

const judged = ['REPLAY_FAILED', 'REJECTED_BY_GUARD', 'NO_CHANGE'];

export function summarize(out: string) {
  const { records } = loadLines(join(out, 'results.jsonl'));
  if (!records.length || !verifyChain(records).ok) throw new Error('Missing or invalid ledger');
  const selected = records[0]!.selected as Agent[];
  const ends = records.filter(r => r.action === 'cell_finished');
  const key = (r: LedgerRecord) => JSON.stringify([r.agent, r.arm, r.testId, r.run]);
  const cells = [...new Map(ends.map(r => [key(r), r])).values()];
  // What the totals would be if the first result of every cell counted, even without internet.
  const first = [...new Map(ends.filter(r => r.verdict !== 'HARNESS_ERROR').reverse().map(r => [key(r), r])).values()];
  const voided = records.filter(r => r.action === 'cell_void').length;
  const planned = schedule(selected, Number(records[0]!.runs)).length;
  const pick = (rows: LedgerRecord[], arm: string) => rows.filter(r => r.arm === arm);
  const ok = (rows: LedgerRecord[]) => `${rows.filter(r => r.verifiedFixed).length}/${rows.length}`;
  const median = (rows: LedgerRecord[]) => {
    const ms = rows.map(r => Number(r.workerMs)).sort((a, b) => a - b);
    return ms.length ? `${Math.round(ms[Math.floor(ms.length / 2)]! / 1000)} s` : 'n/a';
  };
  const table = (name: string, groups: [string, LedgerRecord[]][]) => [`| ${name} | Bare | V1 | V2 |`, '| --- | :---: | :---: | :---: |',
    ...groups.map(([label, rows]) => `| ${label} | ${arms.map(arm => ok(pick(rows, arm))).join(' | ')} |`), ''];
  const row = (label: string, value: (rows: LedgerRecord[]) => unknown) => `| ${label} | ${arms.map(arm => value(pick(cells, arm))).join(' | ')} |`;
  const count = (verdict: string) => (rows: LedgerRecord[]) => rows.filter(r => r.verdict === verdict).length;
  const seen = [...new Set(cells.map(r => `${r.agent}: ${r.model || 'not reported'}`))].sort();
  const lines = ['# Benchmark: agent alone, V1 and V2', '', `Cells finished: ${cells.length} of ${planned}.`, '',
    ...table('Verified fixes', selected.map(agent => [agent, cells.filter(r => r.agent === agent)])),
    ...table('Sample', targets.map(({ testId, class: kind }) => [kind, cells.filter(r => r.testId === testId)])),
    '| All cells | Bare | V1 | V2 |', '| --- | :---: | :---: | :---: |', row('Verified', ok),
    ...(voided ? [`| Verified, if runs without internet or cut by sleep count | ${arms.map(arm => ok(pick(first, arm))).join(' | ')} |`] : []),
    row('95% interval', rows => rows.length ? interval(rows.filter(r => r.verifiedFixed).length, rows.length).map(p => `${(p * 100).toFixed(0)}%`).join(' to ') : 'n/a'),
    row('False "fixed" claims', rows => rows.filter(r => r.claimedFixed === 'claimed' && judged.includes(String(r.verdict))).length),
    ...['NO_CHANGE', 'REJECTED_BY_GUARD', 'REPLAY_FAILED', 'TIMEOUT', 'ERROR', 'HARNESS_ERROR'].map(v => row(v, count(v))),
    row('Attempts used', rows => rows.reduce((n, r) => n + Number(r.attempts), 0)), row('Median agent time', median), '',
    `Models reported: ${seen.join('; ')}.`,
    `Cut off and started again: ${records.filter(r => r.action === 'cell_interrupted').length}. Paused at a usage limit: ${records.filter(r => r.action === 'cell_paused').length}. Started again because the benchmark's own setup failed: ${ends.filter(r => r.verdict === 'HARNESS_ERROR').length}. Started again because the internet was down or the laptop slept: ${voided}.`, ''];
  writeFileSync(join(out, 'summary.md'), lines.join('\n'));
  return lines.join('\n');
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { v1: { type: 'string' }, work: { type: 'string' }, out: { type: 'string' },
    'summary-only': { type: 'boolean' } } });
  if (!values.out) throw new Error('--out is required');
  const out = resolve(values.out);
  mkdirSync(out, { recursive: true });
  const lock = await acquireLock(out);
  try {
    if (values['summary-only']) console.log(summarize(out));
    else {
      if (!values.v1 || !values.work) throw new Error('--v1 and --work are required');
      await compare({ v1: values.v1, work: resolve(values.work), out });
      console.log(readFileSync(join(out, 'summary.md'), 'utf8'));
    }
  } finally { lock.release(); }
}

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { arch } from 'node:os';
import { parseArgs } from 'node:util';
import { classify } from './classify.ts';
import { cleanup } from './cleanup.ts';
import { fingerprint } from './fingerprint.ts';
import { git } from './fixer.ts';
import { failureInterval } from './evidence.ts';
import { readAttempts, readManifest, writeRunJson } from './run-data.ts';
import { runFile } from './runner.ts';
import { safePath } from './safe-path.ts';
import { repositoryRoot } from './target.ts';

const locks = ['package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lock', 'poetry.lock', 'uv.lock', 'requirements.txt'];

function lockfiles(root: string) {
  return Object.fromEntries(locks.filter(name => existsSync(safePath(root, name)))
    .map(name => [name, createHash('sha256').update(readFileSync(safePath(root, name))).digest('hex')]));
}

/** Everything recorded about one failure, plus what this machine adds. Outputs were scrubbed when the ledger was written. */
export function buildBundle(runDir: string, testId?: string, seed?: number) {
  const manifest = readManifest(runDir);
  const rows = readAttempts(runDir);
  const failures = rows.filter(row => row.outcome === 'fail' && (testId === undefined || row.testId === testId) &&
    (seed === undefined || row.seed === seed));
  const row = failures[0];
  if (!row) throw new RangeError('No recorded failure matches. Check --test and --seed against the morning report');
  if (testId === undefined && new Set(failures.map(f => f.testId)).size > 1) {
    throw new RangeError(`Several tests failed; choose one with --test:\n${[...new Set(failures.map(f => f.testId))].join('\n')}`);
  }
  const { pass, fail } = classify(rows).find(result => result.testId === row.testId)!;
  return {
    version: 1, commit: manifest.commit, dirty: manifest.dirty, origin: manifest.origin ?? null,
    testId: row.testId, framework: manifest.framework ?? 'node', target: Boolean(manifest.target), timeoutMs: manifest.config.timeoutMs,
    seed: row.seed, order: row.order, outcome: row.outcome, exitCode: row.exitCode ?? null, durationMs: row.durationMs,
    fingerprint: fingerprint(row.testId, row.outputTail, manifest.origin), outputTail: row.outputTail,
    recorded: { node: manifest.node, platform: manifest.platform, pass, fail },
  };
}

export type Bundle = ReturnType<typeof buildBundle>;

export async function reproduce(repoDir: string, bundle: Bundle, runs: number, runner = runFile) {
  const { commit, testId, seed, target, framework } = bundle;
  const file = testId.split('#')[0]!;
  const tree = safePath(repoDir, `.flakeledger/worktrees/repro-${createHash('sha256').update(JSON.stringify([commit, testId, process.pid])).digest('hex').slice(0, 16)}`);
  mkdirSync(safePath(repoDir, '.flakeledger/worktrees'), { recursive: true });
  const clean = () => cleanup(tree, async () => {
    if (existsSync(safePath(tree, '.git'))) await git(repoDir, 'worktree', 'remove', '--force', tree);
    else rmSync(tree, { recursive: true, force: true });
  });
  await clean();
  try {
    await git(repoDir, 'worktree', 'add', '--detach', tree, commit);
    const environment = { node: process.version, platform: process.platform, arch: arch(),
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, locale: Intl.DateTimeFormat().resolvedOptions().locale, lockfiles: lockfiles(tree) };
    const outcomes = { pass: 0, fail: 0, error: 0 };
    let sameFailure = 0;
    for (let i = 0; i < runs; i++) {
      const row = (await runner({ file, seed, timeoutMs: bundle.timeoutMs, worktree: tree, target, framework })).find(r => r.testId === testId);
      if (!row) throw new Error('Missing reproduction result');
      outcomes[row.outcome]++;
      if (row.outcome === 'fail' && fingerprint(testId, row.outputTail, bundle.origin) === bundle.fingerprint) sameFailure++;
    }
    return { environment, runs, outcomes, sameFailure };
  } finally {
    await clean();
  }
}

export async function reproCommand(cwd: string, argv: string[], runner = runFile) {
  const text = { type: 'string' } as const;
  const { values } = parseArgs({ args: argv, options: { 'run-dir': text, test: text, seed: text, runs: text, repo: text, out: text, 'bundle-only': { type: 'boolean' } } });
  if (!values['run-dir']) throw new RangeError('Missing --run-dir');
  const whole = (value: string | undefined, name: string) => {
    if (value === undefined) return undefined;
    if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) < 1) throw new RangeError(`Invalid ${name}`);
    return Number(value);
  };
  const runs = whole(values.runs, '--runs') ?? 10;
  const bundle = buildBundle(safePath(cwd, values['run-dir']), values.test, whole(values.seed, '--seed'));
  if (bundle.dirty) console.warn('The recorded run used a dirty checkout, so the commit alone may not reproduce it.');
  console.log(`${bundle.testId}\nseed ${bundle.seed} at ${bundle.commit.slice(0, 12)} · failure ${bundle.fingerprint} · recorded ${bundle.recorded.fail} of ${bundle.recorded.fail + bundle.recorded.pass} runs`);
  let result: Awaited<ReturnType<typeof reproduce>> | undefined;
  if (!values['bundle-only']) {
    if (bundle.target && !values.repo) throw new RangeError('This run hunted another repository: pass its checkout with --repo');
    result = await reproduce(values.repo ? repositoryRoot(values.repo) : cwd, bundle, runs, runner);
    const { pass, fail, error } = result.outcomes;
    const { low, high } = pass + fail ? failureInterval(fail, pass + fail) : { low: 0, high: 1 };
    console.log(`Reproduced ${fail}/${runs} (${result.sameFailure} with the same failure; pass ${pass}, error ${error}). ` +
      `Failure rate here: ${(100 * low).toFixed(0)}% to ${(100 * high).toFixed(0)}% (95% interval).`);
    if (!fail) console.log('Not reproduced. That is not proof it is fixed: try more --runs, or the original platform.');
  }
  if (values.out) {
    writeRunJson(safePath(cwd, values.out), { ...bundle, reproduction: result ?? null });
    console.log(`Bundle: ${values.out}`);
  }
  return !result || result.outcomes.fail ? 0 : 1;
}

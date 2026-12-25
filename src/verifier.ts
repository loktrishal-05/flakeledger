import { canonicalDir, cleanup } from './cleanup.ts';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { safePath } from './safe-path.ts';
import { allowedEdits, git, gitWithDate, type FixTask } from './fixer.ts';
import { checkPatch, testInventory } from './guards.ts';
import { runFile, type AttemptResult } from './runner.ts';
import { defaultFreshRuns, defaultMaxFreshRuns, maxRemainingRate, replayPlan, runsNeeded, type ReplayPolicy } from './evidence.ts';

interface Verification {
  parentSha?: string;
  task: FixTask;
  repoDir: string;
  fixAttempt: { diff: string; diffHash: string; attempt: number };
  seeds: { failingSeeds: number[]; passingSeeds: number[]; freshCount?: number; maxSeed?: number };
  policy?: ReplayPolicy;
  sandbox?: string;
  runner?: typeof runFile;
  remainingMs?: () => number;
  onGuardOk?: () => void;
  onCandidate?: (candidateSha: string) => void;
  runId?: string;
  history?: { stage: 'base' | 'replay'; sample: Sample }[];
  onSample?: (stage: 'base' | 'replay', sample: Sample) => void;
}

type Sample = Pick<AttemptResult, 'seed' | 'order' | 'outcome' | 'outputTail'> & { candidateSha: string; /** Repeat of the same seed on the base commit. */ repeat?: number };

class Interrupted extends Error {}

function budget(options: Verification) {
  const left = Math.trunc(options.remainingMs?.() ?? Infinity);
  if (left < 1) throw new Interrupted();
  return left;
}

async function sample(options: Verification, worktree: string, stage: 'base' | 'replay', seed: number, candidateSha: string, repeat?: number): Promise<Sample> {
  const full = options.task.timeoutMs ?? 10_000;
  const timeoutMs = Math.min(full, budget(options));
  const saved = options.history?.findLast(row => row.stage === stage && row.sample.seed === seed && row.sample.candidateSha === candidateSha &&
    row.sample.repeat === repeat);
  // A crash can leave the run it interrupted recorded as an error. That proves nothing about the patch, so run it again.
  if (saved && saved.sample.outcome !== 'error') return saved.sample;
  const { task, runner = runFile } = options;
  const rows = await runner({ worktree: canonicalDir(worktree), target: !task.module, file: task.file, seed, timeoutMs, framework: task.framework,
    sandbox: options.sandbox });
  budget(options);
  const row = rows.find(r => r.testId === task.testId && r.seed === seed);
  if (!row) throw new Error('Missing replay result');
  if (timeoutMs < full && rows.some(r => r.outcome === 'error' && r.outputTail.includes(`Timeout after ${timeoutMs} ms`))) {
    throw new Interrupted();
  }
  const sibling = stage === 'replay' && row.outcome === 'pass' && rows.find(r => r.outcome !== 'pass');
  const result = { candidateSha, seed, ...(repeat !== undefined && { repeat }), order: row.order, outcome: sibling ? sibling.outcome : row.outcome,
    outputTail: sibling ? `sibling_regression: ${sibling.testId}: ${sibling.outputTail}` : row.outputTail };
  options.onSample?.(stage, result);
  return result;
}

async function inspect(tree: string, task: FixTask, diff: string, patch: string) {
  const baseFiles: Record<string, string> = {};
  const candidateFiles: Record<string, string> = {};
  writeFileSync(patch, diff, { flag: 'wx', mode: 0o600 });
  // Stage only: no candidate code enters the base checkout.
  await git(tree, 'apply', '--cached', patch);
  const stats = (await git(tree, 'diff', '--cached', '--numstat', '--no-renames', '-z')).split('\0').filter(Boolean);
  const files: string[] = [];
  let additions = 0;
  let deletions = 0;
  for (const stat of stats) {
    const [added, removed, path] = stat.split('\t');
    files.push(path!);
    additions += Number(added);
    deletions += Number(removed);
  }
  const allowed = allowedEdits(tree, task); // Working files are still the pristine base.
  for (const file of allowed) {
    if (file !== task.file && !files.includes(file)) continue;
    baseFiles[file] = await git(tree, 'show', `HEAD:${file}`);
    if (await git(tree, 'ls-files', '--', file)) candidateFiles[file] = await git(tree, 'show', `:${file}`);
  }
  const { violations } = checkPatch({ diff, baseFiles, candidateFiles });
  const rulesHit = [...new Set(violations.map(v => v.rule))];
  if (!files.length || files.some(f => !allowed.includes(f))) rulesHit.push('outside-allowed-files');
  const before = testInventory(baseFiles[task.file]!, task.file);
  const after = testInventory(candidateFiles[task.file] ?? '', task.file);
  return { files, additions, deletions, guards: { rulesHit, testsBefore: before.tests, testsAfter: after.tests,
    assertionsBefore: before.assertions, assertionsAfter: after.assertions } };
}

export async function verify(options: Verification) {
  const { repoDir, task, fixAttempt, seeds } = options;
  const { failingSeeds, passingSeeds, freshCount = defaultFreshRuns } = seeds;
  const { diff, diffHash } = fixAttempt;
  if ((options.parentSha !== undefined && !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(options.parentSha)) ||
      !failingSeeds.length || !Number.isSafeInteger(freshCount) || freshCount < 1 ||
      createHash('sha256').update(diff).digest('hex') !== diffHash) throw new Error('Invalid verification evidence');
  const p = failingSeeds.length / (failingSeeds.length + passingSeeds.length);
  const max = [...failingSeeds, ...passingSeeds].reduce((n, seed) => Math.max(n, seed), seeds.maxSeed ?? 0);
  const base: Sample[] = [];
  const replay: Sample[] = [];
  const observed = failingSeeds.length + passingSeeds.length;
  const policy = options.policy ?? {};
  function gather(seeded: boolean) {
    const { fresh, ...plan } = replayPlan(policy, seeded, failingSeeds.length, observed, freshCount);
    return { failingSeeds, passingSeeds, freshSeeds: Array.from({ length: fresh }, (_, i) => max + i + 1), base, replay, p,
      missProbability: (1 - p) ** fresh,
      // Missing on evidence recorded before this field existed.
      assurance: { ...plan, seeded, maxRemainingRate: maxRemainingRate(fresh, plan.confidence) } };
  }
  let evidence = gather(true);
  const current = async () => (await git(repoDir, 'rev-parse', 'HEAD')).trim() === task.baseCommit;
  if (!await current()) return { verdict: 'STALE', evidence } as const;
  const dir = safePath(repoDir, '.flakeledger/worktrees');
  mkdirSync(dir, { recursive: true });
  const scope = JSON.stringify([options.runId, task.testId, fixAttempt.attempt, diffHash]);
  const name = `verify-${createHash('sha256').update(scope).digest('hex').slice(0, 20)}`;
  const tree = safePath(dir, name);
  const patch = safePath(dir, `${name}.patch`);
  const clean = () => cleanup(tree, async () => {
    rmSync(patch, { force: true });
    if (existsSync(safePath(tree, '.git'))) await git(repoDir, 'worktree', 'remove', '--force', tree);
    else rmSync(tree, { recursive: true, force: true });
  });
  await clean();
  try {
    await git(repoDir, 'worktree', 'add', '--detach', tree, task.baseCommit);
    const change = await inspect(tree, task, diff, patch);
    if (change.guards.rulesHit.length) return { verdict: 'REJECTED_BY_GUARD', evidence, change } as const;
    options.onGuardOk?.();
    const index = (await git(tree, 'write-tree')).trim();
    const date = (await git(repoDir, 'show', '-s', '--format=%cI', task.baseCommit)).trim();
    const candidateSha = (await gitWithDate(repoDir, date, '-c', 'user.name=FlakeLedger', '-c', 'user.email=flakeledger@example.invalid',
      'commit-tree', index, '-p', options.parentSha ?? task.baseCommit, '-m', `Repair ${task.testId}`)).trim();
    options.onCandidate?.(candidateSha);
    await git(tree, 'read-tree', 'HEAD');
    for (const seed of failingSeeds) {
      const result = await sample(options, tree, 'base', seed, candidateSha);
      base.push(result);
      if (result.outcome === 'error') return { verdict: 'ERROR', evidence } as const;
    }
    if (base.some(row => row.outcome !== 'fail')) {
      // The bundled fixture is seeded by design, so a mismatch there means stale evidence.
      if (task.module) return { verdict: 'STALE', evidence } as const;
      // A target's seed may not decide the outcome. Repeat until the base fails once, within the runs that
      // should show a failure at the observed rate. A base that never fails is still stale.
      const limit = Math.min(policy.maxFreshRuns ?? defaultMaxFreshRuns, runsNeeded(p, policy.confidence));
      for (let repeat = 1; repeat <= limit && base.every(row => row.outcome !== 'fail'); repeat++) {
        const result = await sample(options, tree, 'base', failingSeeds[repeat % failingSeeds.length]!, candidateSha, repeat);
        base.push(result);
        if (result.outcome === 'error') return { verdict: 'ERROR', evidence } as const;
      }
      if (base.every(row => row.outcome !== 'fail')) return { verdict: 'STALE', evidence } as const;
      evidence = gather(false);
    }
    await clean();
    // Materialize exactly the guarded index, never files potentially mutated by a test.
    await git(repoDir, 'worktree', 'add', '--detach', tree, candidateSha);
    for (const seed of [...failingSeeds, ...evidence.freshSeeds]) {
      const result = await sample(options, tree, 'replay', seed, candidateSha);
      replay.push(result);
      if (result.outcome === 'error') return { verdict: 'ERROR', evidence } as const;
      if (result.outcome !== 'pass') return { verdict: 'REPLAY_FAILED', evidence, change } as const;
    }
    if (!await current()) return { verdict: 'STALE', evidence } as const;
    // Every run passed, but too few were allowed to support the requested claim.
    if (!evidence.assurance.sufficient) return { verdict: 'INSUFFICIENT_EVIDENCE', evidence, change } as const;
    await git(repoDir, 'update-ref', `refs/flakeledger/${candidateSha}`, candidateSha);
    budget(options);
    return { verdict: 'REPLAY_OK', evidence, change, candidateSha } as const;
  } catch (error) {
    if (error instanceof Interrupted || (options.remainingMs?.() ?? Infinity) < 1) {
      return { verdict: 'VERIFY_INTERRUPTED', evidence } as const;
    }
    throw error;
  } finally {
    await clean();
  }
}

export type Verified = Extract<Awaited<ReturnType<typeof verify>>, { verdict: 'REPLAY_OK' }>;

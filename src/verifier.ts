import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { git, type FixTask } from './fixer.ts';
import { checkPatch, testInventory } from './guards.ts';
import { runFile, type AttemptResult } from './runner.ts';

interface Verification {
  task: FixTask;
  repoDir: string;
  fixAttempt: { diff: string; diffHash: string; attempt: number };
  seeds: { failingSeeds: number[]; passingSeeds: number[]; freshCount?: number; maxSeed?: number };
  runner?: typeof runFile;
  remainingMs?: () => number;
  onGuardOk?: () => void;
  runId?: string;
  history?: { stage: 'base' | 'replay'; sample: Sample }[];
  onSample?: (stage: 'base' | 'replay', sample: Sample) => void;
}

type Sample = Pick<AttemptResult, 'seed' | 'order' | 'outcome' | 'outputTail'>;

async function sample(options: Verification, worktree: string, stage: 'base' | 'replay', seed: number): Promise<Sample> {
  const saved = options.history?.find(row => row.stage === stage && row.sample.seed === seed);
  if (saved) return saved.sample;
  const { task, runner = runFile } = options;
  const timeoutMs = Math.trunc(Math.min(10_000, options.remainingMs?.() ?? Infinity));
  if (timeoutMs < 1) throw new Error('Verification budget exhausted');
  const rows = await runner({ worktree, file: task.file, seed, timeoutMs });
  const row = rows.find(r => r.testId === task.testId && r.seed === seed);
  if (!row) throw new Error('Missing replay result');
  const result = { seed, order: row.order, outcome: row.outcome, outputTail: row.outputTail };
  options.onSample?.(stage, result);
  return result;
}

async function inspect(tree: string, task: FixTask, diff: string) {
  const baseFiles: Record<string, string> = {};
  const candidateFiles: Record<string, string> = {};
  const patch = `${tree}.patch`;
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
  for (const file of [task.file, task.module]) {
    baseFiles[file] = await git(tree, 'show', `HEAD:${file}`);
    if (await git(tree, 'ls-files', '--', file)) candidateFiles[file] = await git(tree, 'show', `:${file}`);
  }
  const { violations } = checkPatch({ diff, baseFiles, candidateFiles });
  const rulesHit = [...new Set(violations.map(v => v.rule))];
  if (!files.length || files.some(f => f !== task.file && f !== task.module)) rulesHit.push('outside-allowed-files');
  const before = testInventory(baseFiles[task.file]!);
  const after = testInventory(candidateFiles[task.file] ?? '');
  return { files, additions, deletions, guards: { rulesHit, testsBefore: before.tests, testsAfter: after.tests,
    assertionsBefore: before.assertions, assertionsAfter: after.assertions } };
}

export async function verify(options: Verification) {
  const { repoDir, task, fixAttempt, seeds } = options;
  const { failingSeeds, passingSeeds, freshCount = 20 } = seeds;
  const { diff, diffHash } = fixAttempt;
  if (!failingSeeds.length || !Number.isSafeInteger(freshCount) || freshCount < 1 ||
      createHash('sha256').update(diff).digest('hex') !== diffHash) throw new Error('Invalid verification evidence');
  const p = failingSeeds.length / (failingSeeds.length + passingSeeds.length);
  const max = [...failingSeeds, ...passingSeeds].reduce((n, seed) => Math.max(n, seed), seeds.maxSeed ?? 0);
  const freshSeeds = Array.from({ length: freshCount }, (_, i) => max + i + 1);
  const base: Sample[] = [];
  const replay: Sample[] = [];
  const evidence = { failingSeeds, passingSeeds, freshSeeds, base, replay, p, missProbability: (1 - p) ** freshCount };
  const current = async () => (await git(repoDir, 'rev-parse', 'HEAD')).trim() === task.baseCommit;
  if (!await current()) return { verdict: 'STALE', evidence } as const;
  const dir = resolve(repoDir, '.flakeledger', 'worktrees');
  mkdirSync(dir, { recursive: true });
  const scope = JSON.stringify([options.runId, task.testId, fixAttempt.attempt, diffHash]);
  const tree = resolve(dir, `verify-${createHash('sha256').update(scope).digest('hex').slice(0, 20)}`);
  async function clean() {
    rmSync(`${tree}.patch`, { force: true });
    if (existsSync(resolve(tree, '.git'))) await git(repoDir, 'worktree', 'remove', '--force', tree);
    else rmSync(tree, { recursive: true, force: true });
  }
  await clean();
  try {
    await git(repoDir, 'worktree', 'add', '--detach', tree, task.baseCommit);
    const change = await inspect(tree, task, diff);
    if (change.guards.rulesHit.length) return { verdict: 'REJECTED_BY_GUARD', evidence, change } as const;
    options.onGuardOk?.();
    const index = (await git(tree, 'write-tree')).trim();
    await git(tree, 'read-tree', 'HEAD');
    for (const seed of failingSeeds) {
      const result = await sample(options, tree, 'base', seed);
      base.push(result);
      if (result.outcome === 'error') return { verdict: 'ERROR', evidence } as const;
      if (result.outcome !== 'fail') return { verdict: 'STALE', evidence } as const;
    }
    await clean();
    // Materialize exactly the guarded index, never files potentially mutated by a test.
    const candidateSha = (await git(repoDir, '-c', 'user.name=FlakeLedger', '-c', 'user.email=flakeledger@example.invalid',
      'commit-tree', index, '-p', task.baseCommit, '-m', `Repair ${task.testId}`)).trim();
    await git(repoDir, 'worktree', 'add', '--detach', tree, candidateSha);
    for (const seed of [...failingSeeds, ...freshSeeds]) {
      const result = await sample(options, tree, 'replay', seed);
      replay.push(result);
      if (result.outcome === 'error') return { verdict: 'ERROR', evidence } as const;
      if (result.outcome !== 'pass') return { verdict: 'REPLAY_FAILED', evidence, change } as const;
    }
    if (!await current()) return { verdict: 'STALE', evidence } as const;
    await git(repoDir, 'update-ref', `refs/flakeledger/${candidateSha}`, candidateSha);
    return { verdict: 'REPLAY_OK', evidence, change, candidateSha } as const;
  } finally {
    await clean();
  }
}

export type Verified = Extract<Awaited<ReturnType<typeof verify>>, { verdict: 'REPLAY_OK' }>;

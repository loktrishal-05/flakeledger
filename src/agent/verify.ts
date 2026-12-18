import { createHash } from 'node:crypto';
import { git } from '../fixer.ts';
import { canonicalJson, scrub } from '../ledger.ts';
import { accessible } from './tools/util.ts';
import { testPath } from '../target.ts';
import type { AttemptResult } from '../runner.ts';
import type { EventPayload } from './events.ts';
import { consecutiveSeeds, seedRuns } from './seed-runs.ts';

type VerifyEvent = 'verify.start' | 'verify.progress' | 'verify.end';
export type VerifyEmit = (type: VerifyEvent, payload: EventPayload<VerifyEvent>) => void;

export async function verifyChange({
  cwd, file, failingSeeds, passingSeeds = [], fresh = 20, timeoutMs, signal, emit,
}: {
  cwd: string; file: string; failingSeeds: number[]; passingSeeds?: number[]; fresh?: number;
  timeoutMs?: number; signal?: AbortSignal; emit?: VerifyEmit;
}) {
  testPath(cwd, file);
  accessible(cwd, file);
  const observed = [...failingSeeds, ...passingSeeds];
  const highest = observed.reduce((max, seed) => Math.max(max, seed), -Infinity);
  if (!failingSeeds.length || !observed.every(Number.isSafeInteger) || new Set(observed).size !== observed.length
    || !Number.isSafeInteger(fresh) || fresh < 0 || !Number.isSafeInteger(highest + fresh)) {
    throw new RangeError('Expected distinct observed seeds with at least one failing seed and a valid fresh count');
  }
  const seeds = [...failingSeeds, ...consecutiveSeeds(fresh, highest)];
  const missProbability = (1 - failingSeeds.length / observed.length) ** fresh;
  const progress = { target: file, done: 0, total: seeds.length };
  emit?.('verify.start', { ...progress });

  let outcomes: AttemptResult[] = [];
  let verdict: 'pass' | 'fail' | 'error' = 'error';
  let receiptId: string | undefined;
  let error: string | undefined;
  const diffFile = () => git(cwd, '--literal-pathspecs', 'diff', '--no-color', '--no-ext-diff', '--no-textconv', '--', file);
  try {
    signal?.throwIfAborted();
    const diff = await diffFile();
    outcomes = await seedRuns({ cwd, file, seeds, timeoutMs, signal }, () => {
      progress.done++;
      emit?.('verify.progress', { ...progress });
    });
    signal?.throwIfAborted();
    if (diff !== await diffFile()) throw new Error('Test file diff changed during verification');
    signal?.throwIfAborted();
    const receipt = { file, seeds, outcomes: outcomes.map(row => row.outcome), diff };
    receiptId = createHash('sha256').update(canonicalJson(receipt)).digest('hex').slice(0, 16);
    verdict = outcomes.some(row => row.outcome === 'error') ? 'error'
      : outcomes.some(row => row.outcome === 'fail') ? 'fail' : 'pass';
  } catch (cause) {
    error = signal?.aborted ? 'Verification aborted' : scrub(cause instanceof Error ? cause.message : String(cause));
  }
  emit?.('verify.end', { ...progress, verdict, receiptId });
  return { verdict, runs: progress.done, failures: outcomes.filter(row => row.outcome !== 'pass'),
    missProbability, receiptId, error };
}

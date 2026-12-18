import { scrub } from '../ledger.ts';
import { runFile, type AttemptResult } from '../runner.ts';
import { accessible } from './tools/util.ts';
import { testPath } from '../target.ts';
import { positive } from './tools/input.ts';

export const defaultTimeoutMs = 30_000;
export const timeoutField = { ...positive(defaultTimeoutMs), maximum: 2 ** 31 - 1 };
export const seedList = (minItems: number, maxItems: number) => ({
  type: 'array' as const, items: { ...positive(), minimum: Number.MIN_SAFE_INTEGER }, minItems, maxItems,
});
export const consecutiveSeeds = (count: number, after = 0) =>
  Array.from({ length: count }, (_, index) => after + index + 1);

export async function seedRuns({ cwd, file, seeds, timeoutMs = defaultTimeoutMs, signal }: {
  cwd: string; file: string; seeds: number[]; timeoutMs?: number; signal?: AbortSignal;
}, progress: (result: AttemptResult) => void = () => {}) {
  testPath(cwd, file);
  accessible(cwd, file);
  const results: AttemptResult[] = [];
  for (let offset = 0; offset < seeds.length && !signal?.aborted; offset += 4) {
    const batch = await Promise.allSettled(seeds.slice(offset, offset + 4).map(async seed => {
      const [result] = await runFile({ file, seed, timeoutMs, target: true, worktree: cwd, signal });
      const clean = { ...result!, outputTail: scrub(result!.outputTail) };
      progress(clean);
      return clean;
    }));
    for (const entry of batch) {
      if (entry.status === 'rejected') throw entry.reason;
      results.push(entry.value);
    }
  }
  return results;
}

export function seedLine({ seed, outcome, outputTail }: AttemptResult) {
  return `seed ${seed} ${outcome}${outputTail ? `: ${outputTail.replaceAll('\n', ' ').replaceAll('\r', ' ')}` : ''}`;
}

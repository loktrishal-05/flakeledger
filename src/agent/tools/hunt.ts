import { classify } from '../../classify.ts';
import { consecutiveSeeds, seedRuns, timeoutField } from '../seed-runs.ts';
import { inputs, positive, text } from './input.ts';
import type { Tool } from './types.ts';

type Input = { file: string; seeds?: number; timeoutMs?: number };
const defaultSeeds = 20;

export const hunt: Tool<Input> = {
  name: 'hunt', kind: 'execute',
  description: 'Run seeded tests before claiming a test is flaky. Use the observed failing and passing seeds with verify after a fix.',
  ...inputs<Input>({ file: text, seeds: { ...positive(defaultSeeds), maximum: 100 }, timeoutMs: timeoutField }, ['file']),
  target: input => input.file,
  title: input => `Hunt ${input.file}`,
  async execute({ file, seeds = defaultSeeds, timeoutMs }, { cwd, signal, progress }) {
    const attempts = await seedRuns({ cwd, file, seeds: consecutiveSeeds(seeds), timeoutMs, signal },
      row => progress?.(`seed ${row.seed}/${seeds} ${row.outcome}`));
    signal.throwIfAborted();
    const results = classify(attempts.map(row => ({ ...row, commit: '' }))).map(row => ({
      ...row,
      firstFailure: attempts.find(attempt => attempt.testId === row.testId && attempt.outcome === 'fail')
        ?.outputTail.trim().slice(0, 300) ?? '',
    }));
    const lines = results.map(row => [
      row.testId, row.verdict, row.failRate ?? 'n/a', JSON.stringify(row.failingSeeds),
      JSON.stringify(row.passingSeeds), row.error, JSON.stringify(row.firstFailure),
    ].join(' | '));
    const flaky = results.filter(row => row.verdict === 'intermittent').flatMap(row => row.failingSeeds);
    if (flaky.length) lines.push(`flaky: reproduce with replay seeds ${JSON.stringify(flaky)}; prove a fix with /verify`);
    return { ok: true, output: ['test | verdict | failRate | failing seeds | passing seeds | errors | first failure', ...lines].join('\n'),
      meta: { results } };
  },
};

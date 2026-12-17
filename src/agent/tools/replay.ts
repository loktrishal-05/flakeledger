import { seedLine, seedList, seedRuns } from '../seed-runs.ts';
import { inputs, text } from './input.ts';
import type { Tool } from './types.ts';

type Input = { file: string; seeds: number[] };

export const replay: Tool<Input> = {
  name: 'replay', kind: 'execute',
  description: 'Reproduce test outcomes using the exact supplied seeds. Require a verify pass before claiming a flaky-test fix works.',
  ...inputs<Input>({ file: text, seeds: seedList(1, 50) }, ['file', 'seeds']),
  target: input => input.file,
  title: input => `Replay ${input.file}`,
  async execute(input, { cwd, signal }) {
    const results = await seedRuns({ ...input, cwd, signal });
    signal.throwIfAborted();
    return { ok: true, output: results.map(seedLine).join('\n'), meta: { results } };
  },
};

import { seedLine, seedList, timeoutField } from '../seed-runs.ts';
import { verifyChange } from '../verify.ts';
import { inputs, positive, text } from './input.ts';
import type { Tool } from './types.ts';

type Input = Pick<Parameters<typeof verifyChange>[0], 'file' | 'failingSeeds' | 'passingSeeds' | 'fresh' | 'timeoutMs'>;

export const verify: Tool<Input> = {
  name: 'verify', kind: 'execute',
  description: 'Replay failing hunt seeds and run fresh seeds against the working tree. Claim a flaky-test fix works only after a verify pass.',
  ...inputs<Input>({
    file: text, failingSeeds: seedList(1, 100), passingSeeds: seedList(0, 100),
    fresh: { ...positive(20), minimum: 0, maximum: 100 }, timeoutMs: timeoutField,
  }, ['file', 'failingSeeds']),
  target: input => input.file,
  title: input => `Verify ${input.file}`,
  async execute(input, { cwd, signal, emitVerify }) {
    const result = await verifyChange({ ...input, cwd, signal, emit: emitVerify });
    const { verdict, runs, failures, missProbability, receiptId, error } = result;
    const output = [
      `verify ${verdict} | ${runs} runs | missProbability ${missProbability}${receiptId ? ` | receipt ${receiptId}` : ''}`,
      ...failures.map(seedLine), ...(error ? [error] : []),
    ].join('\n');
    const exitCode = receiptId && failures.find(row => row.exitCode !== undefined)?.exitCode;
    return { ok: verdict === 'pass', output, meta: exitCode ? { ...result, exitCode } : result };
  },
};

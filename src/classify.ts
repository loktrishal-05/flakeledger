import type { AttemptResult } from './runner.ts';

export type Observation = Pick<AttemptResult, 'testId' | 'seed' | 'outcome'> & { commit: string };

export function classify(records: readonly Observation[]) {
  const groups = new Map<string, { passingSeeds: number[]; failingSeeds: number[]; error: number }>();
  for (const row of records) {
    if (row.commit !== records[0]?.commit) throw new Error('Cannot combine commits');
    const group = groups.get(row.testId) ?? { passingSeeds: [], failingSeeds: [], error: 0 };
    if (row.outcome === 'pass') group.passingSeeds.push(row.seed);
    else if (row.outcome === 'fail') group.failingSeeds.push(row.seed);
    else if (row.outcome === 'error') group.error++;
    else throw new Error('Invalid outcome');
    groups.set(row.testId, group);
  }
  return Array.from(groups, ([testId, group]) => {
    const pass = group.passingSeeds.length;
    const fail = group.failingSeeds.length;
    const verdict = fail ? (pass ? 'intermittent' : 'consistently_failing')
      : pass ? 'not_reproduced' : 'error';
    return { testId, ...group, pass, fail, verdict, failRate: pass + fail ? fail / (pass + fail) : null };
  });
}

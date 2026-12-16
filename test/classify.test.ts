import assert from 'node:assert/strict';
import test from 'node:test';
import { classify, type Observation } from '../src/classify.ts';

test('classifies each test independently, excluding errors from the observed rate', () => {
  const rows = (testId: string, ...outcomes: Observation['outcome'][]) =>
    outcomes.map((outcome, i) => ({ testId, commit: 'abc', seed: i + 1, outcome }));
  const results = classify([
    ...rows('a', 'pass', 'error', 'fail', 'pass'), ...rows('b', 'fail', 'error'),
    ...rows('c', 'pass', 'pass'), ...rows('d', 'error'),
  ]);
  assert.deepEqual(results[0], { testId: 'a', pass: 2, fail: 1, error: 1, passingSeeds: [1, 4],
    failingSeeds: [3], verdict: 'intermittent', failRate: 1 / 3 });
  assert.deepEqual(results.slice(1).map(r => [r.verdict, r.failRate]), [
    ['consistently_failing', 1], ['not_reproduced', 0], ['error', null],
  ]);
  assert.throws(() => classify([...rows('a', 'fail'),
    { testId: 'a', commit: 'def', seed: 2, outcome: 'pass' }]), /commits/);
  assert.deepEqual(classify([]), []);
});

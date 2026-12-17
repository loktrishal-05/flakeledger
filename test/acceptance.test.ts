import assert from 'node:assert/strict';
import test from 'node:test';
import { determinism, invalidFields } from '../scripts/acceptance.ts';

const attempt = {
  testId: 'cart', commit: 'abc', seed: 1, order: 0, outcome: 'pass',
  startedAt: '2026-12-20T01:00:00Z', endedAt: '2026-12-20T01:00:01Z',
};

test('determinism groups across commits, keeping different tests, seeds and orders separate', () => {
  const rows = [attempt, { ...attempt, commit: 'def' }, { ...attempt, testId: 'stock', outcome: 'fail' },
    { ...attempt, seed: 2, outcome: 'fail' }, { ...attempt, order: null, outcome: 'error' }];
  assert.deepEqual(determinism(rows), { groups: 4, repeated: 1, conflicts: [] });
  assert.deepEqual(determinism([...rows, { ...attempt, outcome: 'fail' }]).conflicts,
    ['["cart",1,0]: pass, fail']);
  assert.deepEqual(determinism([]), { groups: 0, repeated: 0, conflicts: [] });
});

test('field check accepts zero order and explicit null order but rejects missing or invalid data', () => {
  assert.deepEqual(invalidFields(attempt), []);
  assert.deepEqual(invalidFields({ ...attempt, order: null, outcome: 'error' }), []);
  for (const field of Object.keys(attempt)) {
    assert.deepEqual(invalidFields({ ...attempt, [field]: undefined }), [field]);
  }
  assert.deepEqual(invalidFields({ ...attempt, commit: ' ', seed: 1.5, startedAt: 'bad', outcome: 'skip' }),
    ['commit', 'seed', 'startedAt', 'outcome']);
});

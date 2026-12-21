import assert from 'node:assert/strict';
import test from 'node:test';
import { checkDemoVideo, determinism, invalidFields } from '../scripts/acceptance.ts';

test('demo video rejects the placeholder, missing link and lookalike hosts', () => {
  for (const text of ['add the unlisted YouTube link here https://youtu.be/demo', '',
    'https://youtube.com.example.org/watch?v=demo', 'See below\nhttps://youtu.be/demo']) {
    assert.throws(() => checkDemoVideo(`**Demo video:** ${text}`),
      { message: 'demo video link not yet added to README' });
  }
});

test('demo video accepts a YouTube link in place of the placeholder', () => {
  for (const text of ['https://youtu.be/demo', '[Watch](https://www.youtube.com/watch?v=demo)']) {
    assert.doesNotThrow(() => checkDemoVideo(`**Demo video:** ${text} (under 3 minutes)`));
  }
});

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

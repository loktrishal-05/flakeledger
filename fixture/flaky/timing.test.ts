import assert from 'node:assert/strict';
import test from 'node:test';
import { mulberry32, seedFromEnv } from '../rng.ts';
import { upload } from './timing.ts';

test('uploads finish in submission order', async (t) => {
  // Advance both timers virtually so host load cannot change the race.
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const random = mulberry32(seedFromEnv());
  const finished: string[] = [];
  const a = upload('A', 1 + 2 * Math.floor(random() * 12)).then(name => finished.push(name));
  const b = upload('B', 4 + 2 * Math.floor(random() * 12)).then(name => finished.push(name));
  t.mock.timers.tick(26);
  await Promise.all([a, b]);
  assert.deepEqual(finished, ['A', 'B']);
});

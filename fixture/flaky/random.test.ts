import assert from 'node:assert/strict';
import test from 'node:test';
import { mulberry32, seedFromEnv } from '../rng.ts';
import { search } from './random.ts';

test('search returns both matching titles', () => {
  const titles = search('Blue', mulberry32(seedFromEnv() ^ 0x51));
  assert.deepEqual(titles, ['Blue sky', 'Blue sea']);
});

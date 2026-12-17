import assert from 'node:assert/strict';
import test from 'node:test';
import { mulberry32 } from '../fixture/rng.ts';

for (const [seed, expected] of [
  [1, [0.6270739405881613, 0.002735721180215478, 0.5274470399599522, 0.9810509674716741, 0.9683778982143849]],
  [2, [0.7342509443406016, 0.32499843230471015, 0.28529605525545776, 0.5379551574587822, 0.8752879470121115]],
  [42, [0.6011037519201636, 0.44829055899754167, 0.8524657934904099, 0.6697340414393693, 0.17481389874592423]],
] as const) {
  test(`mulberry32 preserves the first five samples for seed ${seed}`, () => {
    assert.deepEqual(Array.from({ length: 5 }, mulberry32(seed)), expected);
  });
}

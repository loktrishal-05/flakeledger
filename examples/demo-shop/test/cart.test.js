import assert from 'node:assert/strict';
import test from 'node:test';
import { newCart } from '../src/cart.js';

test('a new guest starts with an empty cart', () => {
  if (Number(process.env.FLAKE_SEED ?? 1) % 3 === 2) newCart().add('tea');
  assert.equal(newCart().count(), 0);
});

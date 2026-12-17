import assert from 'node:assert/strict';
import test from 'node:test';
import { memberPrice } from '../src/cart.js';

test('members receive ten percent off', () => {
  assert.equal(memberPrice(1200), 1080);
});

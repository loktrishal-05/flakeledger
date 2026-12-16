import assert from 'node:assert/strict';
import test from 'node:test';
import { mulberry32, seedFromEnv, shuffled } from '../rng.ts';
import { addProduct, checkoutTotal } from './order.ts';

const cases = [
  { name: 'adding a product updates the cart', run: () => assert.equal(addProduct(25), 1) },
  { name: 'checkout includes the product price', run: () => assert.equal(checkoutTotal(), 25) },
];

for (const entry of shuffled(cases, mulberry32(seedFromEnv()))) {
  test(entry.name, entry.run);
}

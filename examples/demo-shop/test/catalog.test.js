import assert from 'node:assert/strict';
import test from 'node:test';
import { cheapestFirst } from '../src/catalog.js';

test('sale shelf breaks price ties by SKU', () => {
  const arrivals = [{ sku: 'mug', price: 800 }, { sku: 'tea', price: 800 }];
  if (Number(process.env.FLAKE_SEED ?? 1) % 2) arrivals.reverse();
  assert.deepEqual(cheapestFirst(arrivals).map(item => item.sku), ['mug', 'tea']);
});

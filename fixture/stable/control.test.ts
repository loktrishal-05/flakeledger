import assert from 'node:assert/strict';
import test from 'node:test';
import { shippingFee } from './shipping.ts';

test('shipping is charged below the threshold', () => {
  assert.equal(shippingFee(49), 5);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { shippingFee } from './shipping.ts';

test('free shipping includes the threshold', () => {
  assert.equal(shippingFee(50), 0);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { subtotal } from '../src/cart.js';

test('subtotal accounts for quantities in cents', () => {
  assert.equal(subtotal([{ price: 325, quantity: 2 }, { price: 120, quantity: 1 }]), 770);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { dispatchDate } from '../src/delivery.js';

test('dispatch labels use the UTC warehouse date', () => {
  const offset = Number(process.env.FLAKE_SEED ?? 1) % 2 ? -5 : 8;
  assert.equal(dispatchDate(Date.UTC(2026, 10, 9, 23), offset), '2026-11-09');
});

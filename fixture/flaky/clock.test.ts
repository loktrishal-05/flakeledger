import assert from 'node:assert/strict';
import test from 'node:test';
import { mulberry32, seedFromEnv } from '../rng.ts';
import { receiptDay } from './clock.ts';

test('receipt uses the customer calendar day', () => {
  const random = mulberry32(seedFromEnv());
  const minute = Math.floor(random() * 1440);
  const offsetMinutes = random() < 0.5 ? -480 : 600;
  const now = Date.UTC(2026, 0, 15) + minute * 60_000;
  const local = minute + offsetMinutes;
  const expected = local < 0 ? '2026-01-14' : local >= 1440 ? '2026-01-16' : '2026-01-15';
  assert.equal(receiptDay({ now, offsetMinutes }), expected);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { checkPolicy, failureInterval, maxRemainingRate, replayPlan, runsNeeded } from '../src/evidence.ts';

test('run counts match n = ceil(log(1-C) / log(1-p)) and are minimal', () => {
  assert.equal(runsNeeded(0.1), 29);
  assert.equal(runsNeeded(0.05), 59);
  assert.equal(runsNeeded(0.01), 299);
  assert.equal(runsNeeded(1), 1);
  for (const rate of [0.001, 0.02, 0.14, 0.5, 0.999]) for (const confidence of [0.8, 0.95, 0.99]) {
    const n = runsNeeded(rate, confidence);
    assert.ok((1 - rate) ** n <= 1 - confidence + 1e-12);
    if (n > 1) assert.ok((1 - rate) ** (n - 1) > 1 - confidence - 1e-12);
  }
});

test('boundary inputs are rejected instead of producing an infinite or zero replay', () => {
  for (const bad of [0, -0.1, 1.1, NaN, Infinity]) assert.throws(() => runsNeeded(bad), RangeError);
  for (const bad of [0, 1, NaN]) assert.throws(() => runsNeeded(0.5, bad), RangeError);
  assert.throws(() => maxRemainingRate(-1), RangeError);
  assert.throws(() => failureInterval(2, 1), RangeError);
  assert.throws(() => failureInterval(0, 0), RangeError);
  for (const policy of [{ confidence: 1 }, { detectRate: 0 }, { maxFreshRuns: 0 }, { maxFreshRuns: 1.5 }]) {
    assert.throws(() => checkPolicy(policy), RangeError);
  }
});

test('20 clean runs only rule out remaining rates above about 14%', () => {
  assert.ok(Math.abs(maxRemainingRate(20) - 0.1391) < 1e-4);
  assert.equal(maxRemainingRate(0), 1);
  assert.ok(maxRemainingRate(runsNeeded(0.05)) <= 0.05);
});

test('Wilson interval contains the estimate and handles all-pass and all-fail', () => {
  const { low, high } = failureInterval(5, 100);
  assert.ok(Math.abs(low - 0.0215) < 1e-3 && Math.abs(high - 0.1118) < 1e-3);
  assert.equal(failureInterval(0, 10).low, 0);
  assert.equal(failureInterval(10, 10).high, 1);
});

test('a simulated unfixed flake slips through no more often than the plan allows', () => {
  // Small deterministic generator: a statistical claim should not itself be flaky.
  let state = 1;
  const random = () => (state = (state * 48271) % 2147483647) / 2147483647;
  const n = runsNeeded(0.05);
  let missed = 0;
  for (let i = 0; i < 4000; i++) {
    let failed = false;
    for (let j = 0; j < n; j++) if (random() < 0.05) failed = true;
    if (!failed) missed++;
  }
  assert.ok(missed / 4000 < 0.06, `missed ${missed}`);
});

test('plan keeps 20 runs for seeded tests, scales for others and reports an insufficient cap', () => {
  assert.deepEqual(replayPlan({}, true, 5, 100), { confidence: 0.95, target: null, needed: 20, fresh: 20, sufficient: true });
  const repeated = replayPlan({}, false, 5, 100);
  assert.equal(repeated.fresh, runsNeeded(failureInterval(5, 100).low));
  assert.ok(repeated.fresh > 100 && repeated.sufficient);
  assert.equal(replayPlan({ detectRate: 0.05 }, true, 5, 100).fresh, 59);
  const capped = replayPlan({ detectRate: 0.01, maxFreshRuns: 50 }, true, 5, 100);
  assert.deepEqual([capped.fresh, capped.needed, capped.sufficient], [50, 299, false]);
});

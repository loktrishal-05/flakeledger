/** Statistics for replay evidence. They assume independent runs; correlated runs prove less. */
export const defaultConfidence = 0.95;
export const defaultFreshRuns = 20;
export const defaultMaxFreshRuns = 300;

function open(value: number, name: string) {
  if (!(value > 0 && value < 1)) throw new RangeError(`${name} must be between 0 and 1, exclusive`);
}

/** Clean runs needed to see at least one failure with this confidence, if the test still fails at `rate`. */
export function runsNeeded(rate: number, confidence = defaultConfidence) {
  open(confidence, 'Confidence');
  if (rate === 1) return 1;
  open(rate, 'Failure rate');
  return Math.max(1, Math.ceil(Math.log1p(-confidence) / Math.log1p(-rate)));
}

/** Highest remaining failure rate that `runs` clean runs fail to rule out (exact one-sided bound). */
export function maxRemainingRate(runs: number, confidence = defaultConfidence) {
  open(confidence, 'Confidence');
  if (!Number.isSafeInteger(runs) || runs < 0) throw new RangeError('Runs must be a non-negative integer');
  return runs === 0 ? 1 : -Math.expm1(Math.log1p(-confidence) / runs);
}

/** Two-sided 95% Wilson interval for an observed failure rate. */
export function failureInterval(failures: number, runs: number) {
  if (!Number.isSafeInteger(failures) || !Number.isSafeInteger(runs) || runs < 1 || failures < 0 || failures > runs) {
    throw new RangeError('Expected 0 <= failures <= runs and at least one run');
  }
  const z = 1.959963984540054;
  const p = failures / runs;
  const scale = 1 + z * z / runs;
  const center = (p + z * z / (2 * runs)) / scale;
  const half = z * Math.sqrt(p * (1 - p) / runs + z * z / (4 * runs * runs)) / scale;
  return { low: failures === 0 ? 0 : Math.max(0, center - half), high: failures === runs ? 1 : Math.min(1, center + half) };
}

export interface ReplayPolicy {
  confidence?: number;
  /** Remaining failure rate the replay must be able to detect. Unset keeps the fixed default count for seeded tests. */
  detectRate?: number;
  maxFreshRuns?: number;
}

export function checkPolicy({ confidence, detectRate, maxFreshRuns }: ReplayPolicy) {
  if (confidence !== undefined) open(confidence, '--confidence');
  if (detectRate !== undefined) open(detectRate, '--detect-rate');
  if (maxFreshRuns !== undefined && (!Number.isSafeInteger(maxFreshRuns) || maxFreshRuns < 1 || maxFreshRuns > 100_000)) {
    throw new RangeError('--max-fresh-runs must be a whole number from 1 to 100000');
  }
}

/**
 * Choose the replay size before the first replay, so stopping early only ever rejects.
 * Tests that ignore seeds use the low end of the observed rate: a lucky Hunter sample must not shrink the proof.
 */
export function replayPlan(policy: ReplayPolicy, seeded: boolean, failures: number, runs: number, freshCount = defaultFreshRuns) {
  checkPolicy(policy);
  const { confidence = defaultConfidence, maxFreshRuns = defaultMaxFreshRuns } = policy;
  const target = policy.detectRate ?? (seeded ? undefined : failureInterval(failures, runs).low);
  const needed = target === undefined ? freshCount : Math.max(freshCount, runsNeeded(target, confidence));
  // An untouched default must not shrink an explicit fixed count.
  const fresh = target === undefined ? freshCount : Math.min(needed, Math.max(maxFreshRuns, policy.maxFreshRuns === undefined ? freshCount : 1));
  return { confidence, target: target ?? null, needed, fresh, sufficient: fresh >= needed };
}

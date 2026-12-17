export const chaosPoints = ['attempt-appended', 'attempt-done', 'omega-checkpoint', 'fix-started', 'push-intent', 'pr-intent'] as const;
type ChaosPoint = typeof chaosPoints[number];

export function chaosHook(point?: string, after?: number) {
  if (point !== undefined && !chaosPoints.some(name => name === point)) {
    throw new RangeError(`--chaos-kill-at requires one of: ${chaosPoints.join(', ')}`);
  }
  if (after !== undefined && (!Number.isSafeInteger(after) || after < 1)) {
    throw new RangeError('--chaos-kill-after requires a positive integer');
  }
  const target = point ?? (after === undefined ? undefined : chaosPoints[0]);
  let remaining = after ?? 1;
  return (current: ChaosPoint) => {
    if (current === target && --remaining === 0) process.kill(process.pid, 'SIGKILL');
  };
}

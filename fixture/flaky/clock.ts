export function receiptDay(clock: { now: number; offsetMinutes: number }) {
  return new Date(clock.now).toISOString().slice(0, 10);
}

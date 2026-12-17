export function dispatchDate(instant, shopperOffsetHours) {
  const localTime = instant + shopperOffsetHours * 3_600_000;
  return new Date(localTime).toISOString().slice(0, 10);
}

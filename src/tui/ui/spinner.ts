export const SPINNERS = {
  ledger: ["·  ", "·· ", "···", " ··", "  ·", "  ×", "   "],
  dots: [..."⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏"],
  line: [..."-\\|/"],
};

export function spinnerFrame(name: keyof typeof SPINNERS, elapsedMs: number, intervalMs = 80) {
  const frames = SPINNERS[name];
  return frames[Math.trunc(Math.max(0, elapsedMs) / Math.max(1, intervalMs)) % frames.length]!;
}

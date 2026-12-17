import type { Rect, ScreenBuffer, Style } from "../../term/buffer.ts";
import { parseHex } from "../../term/color.ts";
import type { Motion } from "../../theme/motion.ts";
import type { Palette } from "../../theme/palette.ts";
import { chance, int, pick, sceneRandom } from "./prng.ts";

const STREAK_MS = 600;
const starTokens = ["textMuted", "textSecondary", "textPrimary"] as const;
const skySymbols = {
  unicode: { stars: ["·", "∙", "✦"], moon: "☾", line: ["─", "╲"] },
  ascii: { stars: [".", "+", "*"], moon: "(", line: ["-", "\\"] },
};

type Star = { x: number; y: number; layer: number; period: number; phase: number };

function fade(a: Style, b: Style, fraction: number): Style {
  if (!a.fg || !b.fg) return fraction < 0.5 ? a : b;
  const target = parseHex(b.fg);
  const hex = parseHex(a.fg).map((value, i) =>
    Math.round(value + (target[i]! - value) * fraction).toString(16).padStart(2, "0"));
  return { ...a, fg: "#" + hex.join("") };
}

export class Sky {
  private readonly stars: Star[] = [];
  private readonly streaks: { end: number; x: number; y: number }[] = [];
  private readonly cycle: number;
  private readonly motion: Motion;
  private now = 0;

  constructor(width: number, height: number, seed: number, motion: Motion = "full") {
    this.motion = motion;
    const random = sceneRandom(width, height, seed);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (!chance(random, 0.021)) continue;
        this.stars.push({ x, y, layer: pick(random, [0, 0, 0, 1, 1, 2]),
          period: chance(random, 0.3) ? int(random, 5000, 10000) : 0, phase: random() });
      }
    }
    let end = 0;
    for (let i = 0; i < 8; i++) {
      end += int(random, 20_000, 40_000);
      this.streaks.push({ end, x: int(random, 0, Math.max(0, width - 6)),
        y: int(random, 0, Math.max(0, Math.trunc(height / 2) - 2)) });
    }
    this.cycle = end;
  }

  tick(now: number) {
    this.now = now;
  }

  draw(buf: ScreenBuffer, rect: Rect, palette: Palette, symbols: { unicode: boolean }) {
    const chars = symbols.unicode ? skySymbols.unicode : skySymbols.ascii;
    const styles = starTokens.map(token => palette.style(token));
    for (const { x, y, layer, period, phase } of this.stars) {
      if (x >= rect.width || y >= rect.height) continue;
      let style = styles[1]!;
      if (this.motion === "full" && period) {
        const brightness = 1 - Math.cos(2 * Math.PI * (this.now / period + phase));
        const band = Math.min(1, Math.trunc(brightness));
        style = fade(styles[band]!, styles[band + 1]!, brightness - band);
      }
      buf.set(rect.x + x, rect.y + y, chars.stars[layer]!, style);
    }
    if (rect.width <= 0 || rect.height <= 0) return;
    const drift = this.motion === "off" ? 0 : Math.trunc(this.now / 180_000);
    const moonTrack = Math.max(1, Math.trunc(rect.width / 6));
    const moonX = Math.trunc(rect.width * 0.9) - drift % moonTrack;
    buf.set(rect.x + moonX, rect.y + Math.trunc(rect.height / 6), chars.moon, palette.style("receipt"));
    if (this.motion !== "full") return;

    const time = this.now % this.cycle;
    const streak = this.streaks.find(({ end }) => time >= end - STREAK_MS && time < end);
    if (!streak) return;
    const life = (streak.end - time) / STREAK_MS;
    const style = fade(palette.style("accent"), palette.style("canvas", { dim: true }), 1 - life);
    for (let i = 0; i < Math.ceil(4 * life); i++) {
      const x = streak.x + Math.trunc(3 * (1 - life)) + i;
      const y = streak.y + Math.trunc((x - streak.x) / 2);
      if (x < rect.width && y < rect.height) {
        buf.set(rect.x + x, rect.y + y, chars.line[(x - streak.x) % 2]!, style);
      }
    }
  }
}

import type { Rect, ScreenBuffer } from "../../term/buffer.ts";
import type { Motion } from "../../theme/motion.ts";
import type { Palette } from "../../theme/palette.ts";
import type { Token } from "../../theme/tokens.ts";
import { chance, int, pick, sceneRandom } from "./prng.ts";

const WINDOW_MS = 5000;
const citySymbols = {
  unicode: { walls: "█▀▄▌▐", window: "▪" },
  ascii: { walls: "@-_|:", window: "#" },
};
type Celebration = "pass" | "failure";
type Wall = { x: number; y: number; shape: number; tone: "surface" | "surfaceRaised" };
type Window = { wall: Wall; lamp: number; warmth: "unstable" | "receipt" };

export class Skyline {
  private walls: Wall[] = [];
  private windows: Window[] = [];
  private now = 0;
  private activity = false;
  private shiftActive = false;
  private celebration?: { kind: Celebration; start: number };
  private readonly seed: number;
  private readonly motion: Motion;

  constructor(width: number, height: number, seed: number, motion: Motion = "full") {
    this.seed = seed;
    this.motion = motion;
    this.resize(width, height);
  }

  resize(width: number, height: number) {
    this.walls = [];
    this.windows = [];
    if (height <= 0) return;
    const random = sceneRandom(width, height, this.seed);
    for (let left = 0; left < width;) {
      const right = Math.min(width, left + int(random, 5, 11));
      const roof = int(random, 0, Math.max(0, height - 3));
      const cap = pick(random, [1, 2]);
      const tone = pick(random, ["surface", "surfaceRaised"] as const);
      for (let x = left; x < right; x++) {
        const edge = x === left || x === right - 1;
        for (let y = roof; y < height; y++) {
          const shape = y === roof ? cap : edge ? (x === left ? 4 : 3) : 0;
          const wall = { x, y, shape, tone };
          this.walls.push(wall);
          if (!edge && (x - left) % 2 === 1 && (y - roof) % 2 === 1 && chance(random, 0.75)) {
            this.windows.push({ wall, lamp: random(), warmth: pick(random, ["unstable", "receipt"]) });
          }
        }
      }
      left = right + int(random, 0, 2);
    }
  }

  setActivity(on: boolean) {
    this.activity = on;
  }

  celebrate(kind: Celebration, now: number) {
    if (this.motion === "full") this.celebration = { kind, start: now };
  }

  tick(now: number) {
    if (Math.trunc(now / WINDOW_MS) !== Math.trunc(this.now / WINDOW_MS)) {
      this.shiftActive = this.activity;
    }
    this.now = now;
  }

  private windowToken(window: Window, i: number, width: number): Token | undefined {
    const time = this.motion === "off" ? 0 : this.now;
    const { kind, start = time } = this.celebration ?? {};
    const elapsed = time - start;
    if (kind === "pass" && elapsed >= 0 && elapsed < 1000 && window.wall.x < width * elapsed / 1000) {
      return "pass";
    }
    if (kind === "failure" && elapsed >= 0 && elapsed < 2000 && i === Math.trunc(start) % this.windows.length) {
      return "failure";
    }

    // Restore one lamp before moving to the next, keeping the ambient skyline sparse.
    const phase = Math.trunc(time / WINDOW_MS) % (2 * this.windows.length);
    const toggled = phase === 2 * i + 1;
    const lit = (window.lamp < 0.25) !== toggled;
    const active = this.motion === "full" ? this.activity : this.motion === "reduced" && this.shiftActive;
    const extra = window.lamp < 0.7 ||
      (this.motion === "full" && window.lamp < 0.8 && (Math.trunc(time / 600) + i) % 3 !== 0);
    return lit || (active && extra) ? window.warmth : undefined;
  }

  draw(buf: ScreenBuffer, rect: Rect, palette: Palette, symbols: { unicode: boolean }) {
    const chars = symbols.unicode ? citySymbols.unicode : citySymbols.ascii;
    const surfaces = { surface: palette.style("surface"), surfaceRaised: palette.style("surfaceRaised") };
    for (const { x, y, shape, tone } of this.walls) {
      if (x < rect.width && y < rect.height) {
        const style = surfaces[tone];
        buf.set(rect.x + x, rect.y + y, chars.walls[shape]!, style.fg ? style : { dim: true });
      }
    }
    this.windows.forEach((window, i) => {
      const { x, y, tone } = window.wall;
      if (x >= rect.width || y >= rect.height) return;
      const token = this.windowToken(window, i, rect.width);
      if (token) {
        const bg = surfaces[tone].fg;
        buf.set(rect.x + x, rect.y + y, chars.window, palette.style(token, { bg }));
      }
    });
  }
}

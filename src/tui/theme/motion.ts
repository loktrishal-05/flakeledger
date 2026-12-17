import type { Capabilities } from "../term/caps.ts";

export type Motion = "full" | "reduced" | "off";
type Preference = Motion | "auto";

export function resolveMotion({ flag, config, env, caps }: {
  flag?: Preference;
  config?: Preference;
  env: NodeJS.ProcessEnv;
  caps: Pick<Capabilities, "tty" | "color">;
}): Motion {
  if (!caps.tty || env.NO_COLOR || env.TERM === "dumb" || env.CI === "true") return "off";
  const mode = flag ?? config ?? env.FLAKELEDGER_MOTION;
  if (mode === "full" || mode === "reduced" || mode === "off") return mode;
  return caps.color === "truecolor" || caps.color === "256" ? "full" : "reduced";
}

type Animation = { due: number; interval: number; tick: (time: number) => void };

export class Animator {
  private readonly animations = new Map<string, Animation>();
  private readonly motion: Motion;
  private readonly now: () => number;
  private paused = false;

  constructor({ motion, now }: { motion: Motion; now: () => number }) {
    this.motion = motion;
    this.now = now;
  }

  register(id: string, fps: number, tick: Animation["tick"]) {
    if (this.motion === "off") return;
    if (!Number.isFinite(fps) || fps <= 0) throw new RangeError("Expected positive finite fps");
    const rate = this.motion === "reduced" ? Math.min(fps, 10) : fps;
    const interval = 1000 / rate;
    this.animations.set(id, { interval, due: this.now() + interval, tick });
  }

  unregister(id: string) {
    this.animations.delete(id);
  }

  pauseAll() { this.paused = true; }
  resumeAll() { this.paused = false; }
  idle() { return this.paused || this.animations.size === 0; }

  // Skip missed frames after a pause or a slow render.
  frameDue(now = this.now()): boolean {
    let changed = false;
    for (const animation of this.animations.values()) {
      if (this.paused) break;
      if (now < animation.due) continue;
      animation.due = now + animation.interval;
      animation.tick(now);
      changed = true;
    }
    return changed;
  }
}

import test from "node:test";
import assert from "node:assert/strict";
import { Animator, resolveMotion } from "../src/tui/theme/motion.ts";

test("motion overrides, automatic depths and mandatory stops", () => {
  const caps = { tty: true, color: "256" } as const;
  const env = { FLAKELEDGER_MOTION: "off" };
  assert.equal(resolveMotion({ caps, env }), "off");
  assert.equal(resolveMotion({ caps, env, config: "reduced" }), "reduced");
  assert.equal(resolveMotion({ caps, env, config: "reduced", flag: "auto" }), "full");
  assert.equal(resolveMotion({ caps, env, config: "off", flag: "reduced" }), "reduced");
  for (const color of ["truecolor", "256", "16", "none"] as const) {
    assert.equal(resolveMotion({ caps: { ...caps, color }, env: {} }),
      color === "16" || color === "none" ? "reduced" : "full");
  }
  for (const stop of [{ NO_COLOR: "1" }, { TERM: "dumb" }, { CI: "true" }]) {
    assert.equal(resolveMotion({ caps, env: stop, flag: "full" }), "off");
  }
  assert.equal(resolveMotion({ caps: { ...caps, tty: false }, env, flag: "full" }), "off");
});

for (const motion of ["full", "reduced"] as const) {
  test(motion + " schedules independent rates and skips missed frames", () => {
    let time = 0;
    const animator = new Animator({ motion, now: () => time });
    const frames: number[] = [];
    assert.ok(animator.idle());
    assert.throws(() => animator.register("invalid", 0, () => assert.fail()), RangeError);
    animator.register("fast", 20, t => frames.push(t));
    animator.register("slow", 5, t => frames.push(-t));
    const interval = motion === "full" ? 50 : 100;
    assert.equal(animator.frameDue(interval - 1), false);
    assert.ok(animator.frameDue(interval));
    assert.ok(animator.frameDue(199) === (motion === "full"));
    animator.pauseAll();
    time = 1000;
    assert.ok(animator.idle());
    assert.equal(animator.frameDue(), false);
    animator.resumeAll();
    assert.ok(!animator.idle());
    assert.ok(animator.frameDue());
    assert.equal(animator.frameDue(), false);
    assert.deepEqual(frames, motion === "full" ? [50, 199, 1000, -1000] : [100, 1000, -1000]);
    animator.unregister("fast");
    animator.unregister("slow");
    assert.ok(animator.idle());
  });
}

test("off never activates", () => {
  const animator = new Animator({ motion: "off", now: () => 0 });
  animator.register("disabled", 10, () => assert.fail());
  assert.ok(animator.idle());
  assert.equal(animator.frameDue(500), false);
});

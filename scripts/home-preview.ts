import { basename } from "node:path";
import { HomeScene } from "../src/tui/app/home/home.ts";
import { ScreenBuffer } from "../src/tui/term/buffer.ts";
import { detectCapabilities } from "../src/tui/term/caps.ts";
import { installRestore } from "../src/tui/term/lifecycle.ts";
import { Renderer } from "../src/tui/term/renderer.ts";
import { nightShift } from "../src/tui/theme/builtin.ts";
import { Animator, resolveMotion } from "../src/tui/theme/motion.ts";
import { Palette } from "../src/tui/theme/palette.ts";
import pkg from "../package.json" with { type: "json" };

const { env, platform, stdin, stdout } = process;
const seconds = Number(process.argv[2] ?? 10);
if (!Number.isFinite(seconds) || seconds <= 0 || seconds * 1000 > 2 ** 31 - 1) {
  throw new RangeError("Expected a positive preview duration in seconds within the timer limit");
}
if (!stdin.isTTY || !stdout.isTTY) throw new Error("The preview requires an interactive terminal");

const caps = detectCapabilities({ env, platform, isTTY: stdout.isTTY });
const motion = resolveMotion({ env, caps, flag: "full" });
const animator = new Animator({ motion, now: Date.now });
const renderer = new Renderer({ caps, write: text => stdout.write(text) });

function draw() {
  const width = stdout.columns ?? caps.width;
  const height = stdout.rows ?? caps.height;
  const buf = new ScreenBuffer(width, height);
  home.draw(buf, { x: 0, y: 0, width, height });
  renderer.frame(buf);
}

const home = new HomeScene({
  animator, motion, palette: new Palette(nightShift, caps), unicode: caps.unicode,
  info: { version: pkg.version, model: "preview", cwdLabel: basename(process.cwd()) },
  requestRender: draw,
});
const restore = installRestore(renderer, { process });
const onKey = (data: Buffer) => {
  if (data.includes(3)) process.emit("SIGINT");
};

try {
  renderer.start();
  home.show(Date.now());
  draw();
  stdout.on("resize", draw);
  stdin.on("data", onKey);
  const frames = animator.idle() ? undefined : setInterval(() => animator.frameDue(), 84);
  await new Promise<void>(done => setTimeout(done, seconds * 1000));
  clearInterval(frames);
} finally {
  home.hide();
  stdout.off("resize", draw);
  stdin.off("data", onKey);
  stdin.pause();
  restore();
}

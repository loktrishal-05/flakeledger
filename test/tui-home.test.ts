import assert from "node:assert/strict";
import test from "node:test";
import glyphs from "../src/tui/app/home/wordmark.json" with { type: "json" };
import { HomeScene } from "../src/tui/app/home/home.ts";
import { Sky } from "../src/tui/app/home/sky.ts";
import { Skyline } from "../src/tui/app/home/skyline.ts";
import { renderWordmark, wordmarkWidth } from "../src/tui/app/home/wordmark.ts";
import { ScreenBuffer, type Rect } from "../src/tui/term/buffer.ts";
import { stringWidth } from "../src/tui/term/width.ts";
import { nightShift } from "../src/tui/theme/builtin.ts";
import { Animator, type Motion } from "../src/tui/theme/motion.ts";
import { Palette } from "../src/tui/theme/palette.ts";

const palette = new Palette(nightShift, { color: "truecolor" });
const colors = nightShift.colors;
const unicode = { unicode: true };

function frame(width: number, height: number, draw: (buf: ScreenBuffer, rect: Rect) => void) {
  const buf = new ScreenBuffer(width, height);
  draw(buf, { x: 0, y: 0, width, height });
  return buf;
}

function homeFixture(motion: Motion, unicode = true) {
  let time = 0;
  let renders = 0;
  const animator = new Animator({ motion: "full", now: () => time });
  const home = new HomeScene({ animator, motion, palette, unicode,
    info: { version: "0.1.0", model: "local/demo", cwdLabel: "flakeledger" },
    requestRender: () => { renders++; } });
  return {
    animator, home, renders: () => renders,
    advance(now: number) { time = now; return animator.frameDue(); },
    draw: (w: number, h: number) => frame(w, h, (buf, rect) => home.draw(buf, rect)),
  };
}

function skyFrame(sky: Sky, time: number, w = 100, h = 20) {
  sky.tick(time);
  return frame(w, h, (buf, rect) => sky.draw(buf, rect, palette, unicode));
}

function cityFrame(city: Skyline, time: number) {
  city.tick(time);
  return frame(100, 8, (buf, rect) => city.draw(buf, rect, palette, unicode));
}

function windowColumns(buf: ScreenBuffer, color?: string) {
  return buf.toStyledLines().flatMap(row => row.flatMap((cell, x) =>
    cell.ch === "▪" && (!color || cell.fg === color) ? [x] : []));
}

test("the seed and size determine the star field", () => {
  const draw = (width: number, seed = 17) => skyFrame(new Sky(width, 20, seed), 3000, width).toLines();
  assert.deepEqual(draw(100), draw(100));
  assert.deepEqual(draw(101), draw(101));
  const stars = (lines: string[]) => lines.map(line => line.slice(0, 99).replaceAll("☾", " "));
  assert.notDeepEqual(stars(draw(100)), stars(draw(101)));
  assert.notDeepEqual(stars(draw(100)), stars(draw(100, 18)));
});

for (const motion of ["full", "reduced", "off"] as const) {
  test(`star brightness and moon drift in ${motion} mode`, () => {
    const sky = new Sky(100, 20, 17, motion);
    const stars = (time: number) => skyFrame(sky, time).toStyledLines().flat().filter(c => "·∙✦".includes(c.ch));
    const initial = stars(0);
    const later = stars(2000);
    assert.deepEqual(initial.map(c => c.ch), later.map(c => c.ch));
    if (motion === "full") {
      assert.notDeepEqual(initial, later);
      assert.ok(later.some(c => ![colors.textPrimary, colors.textSecondary, colors.textMuted].includes(c.fg!)));
    } else {
      assert.deepEqual(initial, later);
      assert.ok(initial.every(c => c.fg === colors.textSecondary));
    }
    const moon = (time: number) => skyFrame(sky, time).toLines()[3]!.indexOf("☾");
    assert.equal(moon(180_000), moon(0) - Number(motion !== "off"));
  });
}

test("the home registers only visible motion at the mode's cadence", () => {
  for (const [motion, first] of [["off", 0], ["reduced", 1000], ["full", 84]] as const) {
    const { home, animator, advance, renders } = homeFixture(motion);
    home.show();
    home.show();
    assert.equal(animator.idle(), !first);
    assert.equal(advance(first ? first - 1 : 1000), false);
    if (first) assert.equal(advance(first), true);
    assert.equal(renders(), Number(Boolean(first)));
    home.hide();
    assert.ok(animator.idle());
    assert.equal(advance(5000), false);
  }
});

test("a seeded ledger line crosses the sky and fades in 600 ms", () => {
  const sky = new Sky(60, 10, 17);
  const streak = (time: number, source = sky) => skyFrame(source, time, 60, 10).toStyledLines()
    .flatMap((row, y) => row.flatMap((cell, x) => "─╲".includes(cell.ch) ? [{ ...cell, x, y }] : []));
  let start = 19_000;
  while (start < 40_000 && !streak(start).length) start += 50;
  assert.ok(start >= 19_400 && start < 40_000);
  while (streak(start - 1).length) start--;
  const first = streak(start);
  const later = streak(start + 450);
  assert.equal(first[0]?.fg, colors.accent.toLowerCase());
  assert.ok(first.length > later.length && later.length > 0);
  assert.ok(later[0]!.x > first[0]!.x && later[0]!.y > first[0]!.y);
  assert.notEqual(later[0]!.fg, first[0]!.fg);
  assert.equal(streak(start - 1).length, 0);
  assert.equal(streak(start + 600).length, 0);
  for (const motion of ["off", "reduced"] as const) {
    assert.equal(streak(start, new Sky(60, 10, 17, motion)).length, 0);
  }
});

test("pass sweeps the windows and failure lights exactly one window", () => {
  const city = new Skyline(100, 8, 17);
  city.celebrate("pass", 2000);
  const early = windowColumns(cityFrame(city, 2250), colors.pass);
  const late = windowColumns(cityFrame(city, 2750), colors.pass);
  assert.ok(early.length && early.every(x => x < 25));
  assert.ok(late.length > early.length && late.some(x => x >= 25) && late.every(x => x < 75));
  assert.deepEqual(windowColumns(cityFrame(city, 3000), colors.pass), []);
  city.celebrate("failure", 4000);
  assert.deepEqual(windowColumns(cityFrame(city, 3999), colors.failure), []);
  const failed = windowColumns(cityFrame(city, 4000), colors.failure);
  assert.equal(failed.length, 1);
  assert.deepEqual(windowColumns(cityFrame(city, 5999), colors.failure), failed);
  assert.deepEqual(windowColumns(cityFrame(city, 6000), colors.failure), []);
});

test("activity adds lamps, with flicker restricted to full motion", () => {
  const city = new Skyline(100, 8, 17);
  const idle = windowColumns(cityFrame(city, 0)).length;
  city.setActivity(true);
  const active = cityFrame(city, 0);
  assert.ok(windowColumns(active).length > idle);
  assert.notDeepEqual(cityFrame(city, 600).toLines(), active.toLines());
  city.setActivity(false);
  assert.equal(windowColumns(cityFrame(city, 0)).length, idle);

  for (const motion of ["off", "reduced"] as const) {
    const quiet = new Skyline(100, 8, 17, motion);
    const first = cityFrame(quiet, 0).toLines();
    quiet.setActivity(true);
    quiet.celebrate("failure", 3000);
    assert.deepEqual(cityFrame(quiet, 4999).toLines(), first);
    const shift = cityFrame(quiet, 5000).toLines();
    assert.equal(shift.join() === first.join(), motion === "off");
    assert.deepEqual(cityFrame(quiet, 9999).toLines(), shift);
  }
  const quiet = new Skyline(100, 8, 17, "reduced");
  assert.equal(Math.abs(windowColumns(cityFrame(quiet, 5000)).length - idle), 1);
});

test("home fits narrow and short terminals and restores the full scene on resize", () => {
  const { draw } = homeFixture("off");
  const narrow = draw(30, 10).toLines().map(line => line.trim()).filter(Boolean);
  assert.deepEqual(narrow, ["FlakeLedger"]);
  const short = draw(60, 10).toLines().join("\n");
  assert.match(short, /proof before patches/);
  assert.match(short, /enter send · ctrl\+p commands · ctrl\+x l sessions · \? help/);
  assert.match(short, /[☾·∙✦]/);
  assert.doesNotMatch(short, /[▌▐▪]/);
  assert.doesNotMatch(draw(60, 7).toLines().join(""), /[☾∙✦]/);
  const large = draw(120, 40).toLines().join("\n");
  assert.match(large, /[▌▐▪]/);
  assert.match(large, /☾/);
  assert.match(large, /0\.1\.0 · local\/demo · flakeledger/);
  assert.equal(draw(120, 40).toLines().join("\n"), large);
  assert.match(draw(60, 2).toLines().join(""), /FlakeLedger/);
  assert.deepEqual(draw(0, 1).toLines(), [""]);
});

test("ASCII mode covers the scene and user-supplied labels", () => {
  const motion = "full";
  const animator = new Animator({ motion, now: () => 0 });
  const home = new HomeScene({ animator, motion, palette: new Palette(nightShift, { color: "none" }),
    unicode: false, info: { version: "1", model: "démo", cwdLabel: "工".repeat(150) },
    requestRender: () => {} });
  home.show();
  home.setActivity(true);
  animator.frameDue(25_000);
  home.celebrate("pass", 25_000);
  animator.frameDue(25_500);
  const result = frame(120, 40, (buf, rect) => home.draw(buf, rect)).toLines().join("");
  assert.match(result, /\(/);
  assert.match(result, /d\?mo/);
  assert.match(result, /\.{3}/);
  assert.match(result, /@/);
  assert.doesNotMatch(result, /[^ -~]/);
});

test("the JSON wordmark covers each letter and fits forty columns", () => {
  const name = "FlakeLedger";
  for (const letter of name.toUpperCase()) assert.ok(Object.hasOwn(glyphs, letter), letter);
  const lines = renderWordmark(name, palette);
  assert.equal(lines.length, 3);
  for (const line of lines) assert.equal(stringWidth(line[0]!.text), wordmarkWidth(name));
  assert.ok(wordmarkWidth(name) <= 40);
  assert.equal(wordmarkWidth("?"), 3);
});

test("100 by 30 static home snapshot", () => {
  assert.deepEqual(homeFixture("off").draw(100, 30).toLines().map(line => line.trimEnd()), [
    "",
    "                                 ·                          ·",
    "                                          ·                                   ·",
    "              ∙                                                                   ∙       ☾",
    "                          ·                   ∙                         ·       ∙",
    "                                                                                           ∙",
    "        ✦                                                 ·           ✦          ·",
    "",
    "",
    "                                                          ∙           ·",
    "",
    "            ∙                  ███ █  ▄█▄ █ ▞ ██ █  ██ ██▄ ▄██ ██ ██▄",
    "✦                              ██  █  ███ ██  █  █  █  █ █ █ ▄ █  ██▀                 ∙",
    "                               █   ██ █ █ █ ▚ ██ ██ ██ ██▀ ▀██ ██ █ ▚",
    "                                        proof before patches",
    "                                  0.1.0 · local/demo · flakeledger          ·                      ✦",
    "",
    "",
    "                                     ·",
    "",
    "                                       ·",
    "                         ∙                                    ∙",
    "▄▄▄▄▄▄▄▄▄▄  ▄▄▄▄▄▄▄▄▄           ▄▄▄▄▄▄                   ▀▀▀▀▀▀▀▀▀▀",
    "▐████████▌  ▐████▪██▌           ▐▪███▌                   ▐██▪█████▌",
    "▐████████▌  ▐███████▌           ▐████▌        ▄▄▄▄▄▄▄▄▄  ▐████████▌  ▀▀▀▀▀▀ ▄▄▄▄▄▄▄  ▄▄▄▄▄▄▄▄",
    "▐████████▌  ▐███████▌           ▐████▌▀▀▀▀▀▀  ▐███████▌  ▐██▪█████▌  ▐████▌ ▐████▪▌  ▐████▪█▌  ▄▄▄▄▄",
    "▐████████▌  ▐███████▌ ▄▄▄▄▄▄▄▄▄▄▐████▌▐████▌  ▐███████▌  ▐████████▌  ▐████▌ ▐█████▌  ▐██████▌  ▐██▪▌",
    "▐████▪███▌  ▐███████▌ ▐████▪█▪█▌▐▪███▌▐████▌  ▐██▪█▪██▌  ▐████████▌  ▐████▌ ▐█████▌  ▐██████▌  ▐███▌",
    "▐████████▌  ▐███████▌ ▐████████▌▐████▌▐████▌  ▐███████▌  ▐████████▌  ▐████▌ ▐█████▌  ▐██████▌  ▐███▌",
    "                     enter send · ctrl+p commands · ctrl+x l sessions · ? help",
  ]);
});

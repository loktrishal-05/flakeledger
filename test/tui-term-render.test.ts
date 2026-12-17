import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { ScreenBuffer } from "../src/tui/term/buffer.ts";
import { diffFrames, Renderer } from "../src/tui/term/renderer.ts";
import { VirtualTerminal } from "../src/tui/term/virtual.ts";
import { installRestore } from "../src/tui/term/lifecycle.ts";

test("one changed cell needs one CUP, adjacent styled cells share SGR", () => {
  const before = new ScreenBuffer(5, 2);
  const after = before.clone();
  after.set(2, 1, "X", { bold: true });
  const start = "\x1b[2;3H\x1b[0m\x1b[1mX";
  assert.equal(diffFrames(before, after, "none"), start + "\x1b[0m");
  after.set(3, 1, "Y", { bold: true });
  after.set(4, 1, "!");
  assert.equal(diffFrames(before, after, "none"), start + "Y\x1b[0m");
  assert.equal(diffFrames(after, after.clone(), "none"), "");
  after.set(3, 1, "中");
  assert.ok(!diffFrames(null, after, "16").includes("中"));
  before.resize(4, 2);
  assert.equal(diffFrames(before, after, "16"), diffFrames(null, after, "16"));
});

test("OSC 8 and extended SGR survive replay and close before plain cells", () => {
  const b = new ScreenBuffer(4, 1);
  const link = "https://example.org";
  const flags = { bold: true, dim: true, inverse: true, strike: true, italic: true, underline: true };
  b.write(0, 0, "ab", { link, fg: "#ff0000", bg: "#000000", ...flags });
  for (const [depth, fg, bg] of [
    ["truecolor", "#ff0000", "#000000"], ["256", "196", "16"], ["16", "9", "0"],
  ] as const) {
    const vt = new VirtualTerminal(4, 1);
    vt.write(diffFrames(null, b, depth));
    assert.deepEqual(vt.buffer.get(1, 0), { ch: "b", w: 1, link, fg, bg, ...flags });
    assert.deepEqual(vt.buffer.get(2, 0), { ch: " ", w: 1 });
  }
});

test("200 deterministic sparse and dense frames replay exactly", () => {
  let seed = 1234567;
  function pick(n: number) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.trunc(seed / 2 ** 32 * n);
  }
  const vt = new VirtualTerminal(24, 6);
  const chars = [" ", "A", "中", "👩‍💻", "e\u0301", "🦊", "b"];
  let prev: ScreenBuffer | null = null;
  for (let i = 0; i < 200; i++) {
    const next: ScreenBuffer = prev?.clone() ?? new ScreenBuffer(24, 6);
    const edits = i % 10 === 0 ? 180 : pick(20);
    for (let j = 0; j < edits; j++) {
      const x = pick(24), y = pick(6);
      const limit = 24 - x - Number(y === 5);
      next.write(x, y, chars[pick(chars.length)]!, { bold: !!pick(2) }, limit);
    }
    vt.write(diffFrames(prev, next, "truecolor"));
    assert.deepEqual(vt.toLines(), next.toLines(), "frame " + i);
    prev = next;
  }
});

test("renderer snapshots mutable frames, brackets output and restores modes once", () => {
  const vt = new VirtualTerminal(4, 2);
  const chunks: string[] = [];
  const renderer = new Renderer({
    caps: { color: "16", syncOutput: true },
    write(text) { chunks.push(text); vt.write(text); },
  });
  renderer.start({ mouse: true });
  renderer.start();
  assert.equal(chunks.length, 1);
  assert.deepEqual(vt.modes, new Set([1049, 2004, 1004, 1000, 1006]));
  const b = new ScreenBuffer(4, 2);
  renderer.frame(b, { x: 2, y: 1 });
  assert.ok(chunks[1]!.startsWith("\x1b[?2026h"));
  assert.ok(chunks[1]!.endsWith("\x1b[?2026l"));
  assert.ok(vt.modes.has(25));
  assert.deepEqual([vt.x, vt.y], [2, 1]);
  b.write(0, 0, "test");
  renderer.frame(b);
  renderer.frame(b);
  assert.ok(!vt.modes.has(25));
  assert.deepEqual(vt.toLines(), b.toLines());
  renderer.stop();
  renderer.stop();
  assert.equal(chunks.length, 4);
  assert.deepEqual(vt.modes, new Set([25]));
  assert.deepEqual(vt.toLines(), ["    ", "    "]);
  renderer.start({ altScreen: false });
  assert.ok(!vt.modes.has(1049));
  renderer.stop();
});

test("exit, signals and fatal errors restore before reporting and detach cleanly", () => {
  for (const [event, code] of Object.entries({
    exit: 0, SIGINT: 130, SIGTERM: 143, uncaughtException: 1, unhandledRejection: 1,
  })) {
    const log: unknown[] = [];
    const host = Object.assign(new EventEmitter(), {
      stdin: { isTTY: true, setRawMode: (on: boolean) => log.push(on) },
      stderr: { write: (s: string) => log.push(s.includes("failure")) },
      exit: (status: number) => log.push(status),
    });
    const signalCode = event === "SIGTERM" ? (status: number) => log.push(`signal ${status}`) : undefined;
    const uninstall = installRestore({ stop: () => log.push("stop") }, { process: host, onSignal: signalCode });
    host.emit(event, event === "uncaughtException" ? new Error("failure") : "failure");
    uninstall();
    assert.deepEqual(host.eventNames(), []);
    const expected: unknown[] = [true, "stop", false];
    if (code === 1) expected.push(true);
    if (code) expected.push(signalCode ? `signal ${code}` : code);
    assert.deepEqual(log, expected);
    host.stdin.isTTY = false;
    log.length = 0;
    installRestore({ stop: () => log.push("stop") }, { process: host })();
    assert.deepEqual(log, ["stop"]);
  }
});

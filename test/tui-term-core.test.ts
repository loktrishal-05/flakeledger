import test from "node:test";
import assert from "node:assert/strict";
import { detectCapabilities } from "../src/tui/term/caps.ts";
import { charWidth, sliceByWidth, stringWidth, truncate } from "../src/tui/term/width.ts";
import { bg, fg, parseHex, rgbTo16, rgbTo256 } from "../src/tui/term/color.ts";
import { ScreenBuffer, styleKey } from "../src/tui/term/buffer.ts";

function caps(env: Record<string, string | undefined>, platform = "linux", isTTY = true) {
  return detectCapabilities({ env, platform, isTTY });
}

test("capability defaults, overrides and precedence", () => {
  assert.deepEqual(caps({}), {
    color: "16", tty: true, syncOutput: false, unicode: true, width: 80, height: 24,
  });
  assert.equal(caps({}, "linux", false).color, "none");
  assert.equal(caps({ NO_COLOR: "0", FORCE_COLOR: "3" }).color, "none");
  assert.equal(caps({ NO_COLOR: "", TERM: "xterm-256color" }).color, "256");
  for (const [i, expected] of ["none", "16", "256", "truecolor"].entries()) {
    assert.equal(caps({ FORCE_COLOR: String(i), TERM: "dumb" }).color, expected);
  }
  assert.equal(caps({ TERM: "dumb" }).color, "none");
  assert.equal(caps({ TERM: "dumb" }).unicode, false);
  for (const COLORTERM of ["24bit", "truecolor"]) {
    assert.equal(caps({ COLORTERM }).color, "truecolor");
    assert.equal(caps({ COLORTERM }).syncOutput, false);
  }
});

test("modern terminal detection and opt-in conhost fallback", () => {
  const ascii = { FLAKELEDGER_ASCII: "1" };
  assert.equal(caps(ascii).unicode, true);
  assert.equal(caps(ascii, "win32").unicode, false);
  assert.equal(caps({}, "win32").unicode, true);
  assert.equal(caps({ ...ascii, ConEmuANSI: "ON" }, "win32").unicode, true);
  const programs = ["WezTerm", "vscode", "ghostty", "iTerm.app"].map(TERM_PROGRAM => ({ TERM_PROGRAM }));
  for (const env of [...programs, { WT_SESSION: "active" }, { TERM: "xterm-kitty" }]) {
    const result = caps(env);
    assert.equal(result.color, "truecolor");
    assert.ok(result.syncOutput);
    assert.equal(caps({ ...ascii, ...env }, "win32").unicode, !("TERM" in env));
  }
});

test("column widths ignore escapes and count clustered emoji once", () => {
  for (const cp of [0, 9, 127, 159, 0x301, 0x200d, 0xfe0f, 0xe0100]) assert.equal(charWidth(cp), 0);
  assert.equal(stringWidth("abc中Ａ👩🏽‍💻e\u0301"), 10);
  assert.equal(stringWidth("\x1b[31m红\x1b[0m"), 2);
  assert.equal(stringWidth("\x1b]8;;https://example.org\x1b\\hi\x1b]8;;\x07"), 2);
  assert.equal(stringWidth("\x9b3m🙂\x1b[12"), 2);
  assert.equal(stringWidth("\x1b(Bé"), 1);
  assert.equal(sliceByWidth("a中bc", 2, 2), "b");
  assert.equal(sliceByWidth("a中bc", 1, 2), "中");
  assert.equal(truncate("a中bc", 3), "a…");
  assert.equal(truncate("a中bc", 4), "a中…");
  assert.equal(truncate("👩‍💻", 2), "👩‍💻");
  assert.equal(truncate("hi", 0), "");
});

test("nearest xterm colors and SGR", () => {
  const red = parseHex("#ff0000");
  assert.deepEqual(red, [255, 0, 0]);
  assert.throws(() => parseHex("#gg0000"), TypeError);
  assert.equal(rgbTo256(red), 196);
  assert.equal(rgbTo16(red), 9);
  assert.equal(rgbTo256([129, 129, 129]), 244);
  assert.equal(rgbTo256([95, 135, 175]), 67);
  assert.equal(fg(red, "truecolor"), "\x1b[38;2;255;0;0m");
  assert.equal(bg(red, "256"), "\x1b[48;5;196m");
  assert.equal(fg(red, "16"), "\x1b[91m");
  assert.equal(bg([0, 0, 0], "16"), "\x1b[40m");
  assert.equal(bg(red, "none"), "");
});

test("overwriting either half or straddling two pairs repairs wide cells", () => {
  const b = new ScreenBuffer(5, 1);
  b.write(0, 0, "中中!");
  assert.equal(b.get(1, 0)?.w, 0);
  b.set(1, 0, "🙂");
  assert.deepEqual(b.toLines(), [" 🙂 !"]);
  b.set(2, 0, "x");
  assert.deepEqual(b.toLines(), ["  x !"]);
  b.set(2, 0, "中");
  b.set(2, 0, "y");
  assert.deepEqual(b.toLines(), ["  y !"]);
  assert.equal(b.write(3, 0, "z中"), 4);
  assert.equal(b.write(0, 0, "中", {}, 1), 0);
  b.fill({ x: 0, y: 0, width: 6, height: 2 }, "中", { bold: true });
  b.resize(3, 2);
  assert.deepEqual(b.toLines(), ["中 ", "   "]);
  assert.equal(b.toStyledLines()[0]![0]!.bold, true);
  assert.equal(styleKey({ bold: true, dim: true }), styleKey({ dim: true, bold: true }));
  b.clear();
  assert.deepEqual(b.toLines(), ["   ", "   "]);
});

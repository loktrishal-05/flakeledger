import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { TextBuffer } from "../src/tui/app/editor/buffer.ts";
import { Completer, detectTrigger } from "../src/tui/app/editor/complete.ts";
import { PromptEditor } from "../src/tui/app/editor/editor.ts";
import { PromptHistory } from "../src/tui/app/editor/history.ts";
import { DraftStash } from "../src/tui/app/editor/stash.ts";
import { ScreenBuffer } from "../src/tui/term/buffer.ts";
import { Keymap } from "../src/tui/term/keymap.ts";
import type { KeyEvent } from "../src/tui/term/keys.ts";
import { Palette } from "../src/tui/theme/palette.ts";
import { nightShift } from "../src/tui/theme/builtin.ts";

function key(binding: string, text?: string): KeyEvent {
  const parts = binding.split("+");
  const name = parts.pop()!;
  return { type: "key", sequence: binding, name, text, ctrl: parts.includes("ctrl"),
    alt: parts.includes("alt"), shift: parts.includes("shift"), meta: parts.includes("meta") };
}

function sources() {
  return {
    files: () => ["src/app.ts", "src/app.test.ts", "docs/user guide.md"],
    commands: () => [{ name: "help", description: "Show help" }],
    agents: () => [{ id: "review", description: "Review changes" }],
  };
}

function setup(options: Partial<ConstructorParameters<typeof PromptEditor>[0]> = {}) {
  const submitted: string[] = [];
  const editor = new PromptEditor({
    history: new PromptHistory(), keymap: new Keymap(),
    completer: new Completer(sources()), onSubmit: text => submitted.push(text), ...options,
  });
  const press = (...keys: string[]) => keys.forEach(binding => assert.equal(editor.handle(key(binding)), true));
  const type = (text: string) => {
    for (const { segment } of new Intl.Segmenter().segment(text)) editor.handle(key(segment, segment));
  };
  const paste = (text: string) => editor.handle({ type: "paste", text });
  return { editor, buffer: editor.buffer, press, type, paste, submitted };
}

const palette = new Palette(nightShift, { color: "truecolor" });

function draw(editor: PromptEditor, width: number, y = 0, height = editor.height(width)) {
  const screen = new ScreenBuffer(width, y + height);
  const cursor = editor.draw(screen, { x: 0, y, width, height }, palette);
  return { screen, cursor, lines: screen.toLines().map(line => line.trimEnd()) };
}

function withFile(run: (file: string) => void) {
  const dir = mkdtempSync(join(tmpdir(), "flakeledger-editor-"));
  try { run(join(dir, "editor.jsonl")); } finally { rmSync(dir, { recursive: true, force: true }); }
}

const edits = [
  ["backspace deletes a grapheme", "a界👩‍💻", ["left", "backspace"], "a👩‍💻", 0, 1],
  ["delete removes a grapheme", "a👩‍💻界", ["home", "right", "delete"], "a界", 0, 1],
  ["backspace joins lines", "a\nb", ["home", "backspace"], "ab", 0, 1],
  ["delete joins lines", "a\nb", ["up", "end", "delete"], "ab", 0, 1],
  ["left crosses a newline", "a\nb", ["home", "left"], "a\nb", 0, 1],
  ["right crosses a newline", "a\nb", ["ctrl+home", "end", "right"], "a\nb", 1, 0],
  ["home uses the logical line", "a\nbc", ["home"], "a\nbc", 1, 0],
  ["end uses the logical line", "a\nbc", ["home", "end"], "a\nbc", 1, 2],
  ["ctrl+a is home", "a\nbc", ["ctrl+a"], "a\nbc", 1, 0],
  ["ctrl+e is end", "a\nbc", ["home", "ctrl+e"], "a\nbc", 1, 2],
  ["ctrl+home goes to buffer start", "a\nbc", ["ctrl+home"], "a\nbc", 0, 0],
  ["ctrl+end goes to buffer end", "a\nbc", ["ctrl+home", "ctrl+end"], "a\nbc", 1, 2],
  ["ctrl+w deletes a preceding word and its following spaces", "one  two  ", ["ctrl+w"], "one  ", 0, 5],
  ["alt+backspace deletes a Unicode word", "one 界👩‍💻", ["alt+backspace"], "one ", 0, 4],
  ["ctrl+u deletes the line prefix", "a\nbc", ["left", "ctrl+u"], "a\nc", 1, 0],
  ["ctrl+k deletes the line suffix", "abc\ndef", ["ctrl+home", "right", "ctrl+k"], "a\ndef", 0, 1],
  ["ctrl+left crosses a word", "one  two", ["ctrl+left"], "one  two", 0, 5],
  ["alt+left crosses whitespace", "one  two", ["ctrl+left", "alt+left"], "one  two", 0, 0],
  ["ctrl+right finds the next word", "one  two", ["home", "ctrl+right"], "one  two", 0, 5],
  ["alt+right moves past the final word", "one  two", ["home", "ctrl+right", "alt+right"], "one  two", 0, 8],
  ["word movement crosses a newline", "abc\nx", ["home", "ctrl+left"], "abc\nx", 0, 3],
  ["empty boundaries are stable", "", ["left", "right", "backspace", "delete", "ctrl+w", "ctrl+u", "ctrl+k"], "", 0, 0],
] as const;

for (const [name, input, keys, expected, line, col] of edits) {
  test(name, () => {
    const ctx = setup();
    ctx.buffer.setText(input);
    ctx.press(...keys);
    assert.equal(ctx.buffer.text(), expected);
    assert.deepEqual(ctx.buffer.cursor, { line, col });
  });
}

for (const binding of ["shift+enter", "alt+enter", "ctrl+j"]) {
  test(binding + " inserts a newline", () => {
    const { buffer, press } = setup();
    buffer.setText("ac");
    press("left", binding);
    assert.equal(buffer.text(), "a\nc");
    assert.deepEqual(buffer.cursor, { line: 1, col: 0 });
  });
}

test("pasting a short block normalizes line endings and preserves the suffix", () => {
  const { buffer, press, paste } = setup();
  buffer.setText("ab");
  press("left");
  paste("x\r\ny\rz");
  assert.equal(buffer.text(), "ax\ny\nzb");
  assert.deepEqual(buffer.cursor, { line: 2, col: 1 });
  assert.equal(buffer.lineCount(), 3);
  assert.equal(buffer.isEmpty(), false);
});

test("inserting a combining mark keeps the cursor on a grapheme boundary", () => {
  const { buffer, type } = setup();
  type("e");
  type("\u0301");
  assert.equal(buffer.text(), "é");
  assert.deepEqual(buffer.cursor, { line: 0, col: 1 });
});

test("up and down keep a logical goal across a short line", () => {
  const { buffer, press } = setup();
  buffer.setText("abcd\nx\n界👩‍💻yz");
  press("up");
  assert.deepEqual(buffer.cursor, { line: 1, col: 1 });
  press("up");
  assert.deepEqual(buffer.cursor, { line: 0, col: 4 });
  press("down", "down");
  assert.deepEqual(buffer.cursor, { line: 2, col: 4 });
});

test("wrapped movement uses terminal cell columns", () => {
  const { buffer, editor, press } = setup();
  buffer.setText("界ab👩‍💻cd");
  draw(editor, 6);
  press("up");
  assert.deepEqual(buffer.cursor, { line: 0, col: 2 });
  press("down");
  assert.deepEqual(buffer.cursor, { line: 0, col: 6 });
});

test("typing coalesces into word-sized undo and redo steps", () => {
  const { buffer, type, press } = setup();
  type("one two");
  press("ctrl+z");
  assert.equal(buffer.text(), "one ");
  press("ctrl+z");
  assert.equal(buffer.text(), "");
  press("ctrl+shift+z", "ctrl+y");
  assert.equal(buffer.text(), "one two");
  assert.deepEqual(buffer.cursor, { line: 0, col: 7 });
});

test("movement breaks coalescing and a fresh edit invalidates redo", () => {
  const { buffer, type, press } = setup();
  type("abc");
  press("left");
  type("X");
  press("ctrl+z");
  assert.deepEqual(buffer.cursor, { line: 0, col: 2 });
  type("Y");
  press("ctrl+y");
  assert.equal(buffer.text(), "abYc");
});

test("setText resets undo and redo", () => {
  const { buffer, type, press } = setup();
  type("abc");
  press("ctrl+z");
  buffer.setText("new draft");
  press("ctrl+z", "ctrl+y");
  assert.equal(buffer.text(), "new draft");
});

test("history persists capped JSONL records and deduplicates consecutive prompts", () => withFile(file => {
  const history = new PromptHistory(file, 3);
  for (const entry of ["old", "alpha", "alpha", "beta\nline", "alpha"]) history.push(entry);
  const records = readFileSync(file, "utf8").trimEnd().split("\n").map(line => JSON.parse(line));
  assert.deepEqual(records.map(({ text }) => text), ["alpha", "beta\nline", "alpha"]);
  assert.ok(records.every(({ at }) => Number.isFinite(Date.parse(at))));
  assert.deepEqual(new PromptHistory(file).search("al"), ["alpha", "alpha"]);
}));

test("history tolerates an incomplete JSONL record", () => withFile(file => {
  writeFileSync(file, '{"text":"saved","at":"today"}\n{"text":');
  assert.equal(new PromptHistory(file).prev("draft"), "saved");
}));

test("history can be disabled and invalid limits are rejected", () => {
  const history = new PromptHistory(undefined, 0);
  history.push("prompt");
  assert.equal(history.prev("draft"), undefined);
  assert.throws(() => new PromptHistory(undefined, -1), RangeError);
});

test("history restores the unsent draft and stops at the oldest prompt", () => {
  const history = new PromptHistory();
  history.push("first");
  history.push("second");
  const { buffer, type, press } = setup({ history });
  type("unsent");
  press("up");
  assert.equal(buffer.text(), "second");
  press("up", "up");
  assert.equal(buffer.text(), "first");
  press("down");
  assert.equal(buffer.text(), "second");
  press("down", "down");
  assert.equal(buffer.text(), "unsent");
});

test("history only takes over at the first and last visual rows", () => {
  const history = new PromptHistory();
  history.push("previous");
  const { buffer, editor, press } = setup({ history });
  buffer.setText("abcde\nlast");
  draw(editor, 5);
  for (let i = 0; i < 3; i++) {
    press("up");
    assert.equal(buffer.text(), "abcde\nlast");
  }
  press("up");
  assert.equal(buffer.text(), "previous");
  press("down");
  assert.equal(buffer.text(), "abcde\nlast");
});

test("submit records the prompt, clears the editor and ignores whitespace", () => {
  const history = new PromptHistory();
  const { buffer, type, press, submitted } = setup({ history });
  type("  ");
  press("enter");
  assert.deepEqual(submitted, []);
  type("send");
  press("enter");
  assert.deepEqual(submitted, ["  send"]);
  assert.equal(history.prev(""), "  send");
  assert.equal(buffer.isEmpty(), true);
});

test("backslash continuation replaces the slash and is undone atomically", () => {
  const { buffer, type, press, submitted } = setup();
  type("continue\\");
  press("enter");
  assert.equal(buffer.text(), "continue\n");
  assert.deepEqual(buffer.cursor, { line: 1, col: 0 });
  assert.deepEqual(submitted, []);
  press("ctrl+z");
  assert.equal(buffer.text(), "continue\\");
});

for (const [name, input, lineCount] of [
  ["long", "界".repeat(1001), 1],
  ["many-line", Array(16).fill("text").join("\n"), 16],
] as const) {
  test(name + " paste collapses, survives undo and redo, and expands on submit", () => {
    const { editor, buffer, paste, press, submitted } = setup();
    paste(input);
    const token = `[pasted ${lineCount} lines #1]`;
    assert.equal(buffer.text(), token);
    assert.equal(draw(editor, 50).screen.get(2, 0)?.fg, palette.style("receipt").fg);
    press("ctrl+z", "ctrl+y");
    assert.equal(buffer.text(), token);
    press("enter");
    assert.deepEqual(submitted, [input]);
  });
}

test("paste threshold is exclusive and placeholders expand only once", () => {
  const { buffer, paste, press, submitted } = setup();
  const plain = "x".repeat(11) + Array(15).fill("x".repeat(65)).join("\n");
  assert.equal(plain.length, 1000);
  paste(plain);
  assert.equal(buffer.text(), plain);
  const first = "a".repeat(1001);
  const second = "[pasted 1 lines #1]" + first;
  paste(first);
  paste(second);
  press("enter");
  assert.deepEqual(submitted, [plain + first + second]);
});

const triggers = [
  ["@", { kind: "file", query: "", start: 0 }],
  ["edit @src", { kind: "file", query: "src", start: 5 }],
  ["界👩‍💻@src", { kind: "file", query: "src", start: 2 }],
  ["@@re", { kind: "agent", query: "re", start: 0 }],
  ["/he", { kind: "command", query: "he", start: 0 }],
  ["x\n/he", undefined],
  ["@src done", undefined],
  ["/help args", undefined],
] as const;

for (const [input, expected] of triggers) {
  test("completion trigger for " + JSON.stringify(input), () => {
    const buffer = new TextBuffer();
    buffer.setText(input);
    assert.deepEqual(detectTrigger(buffer), expected);
  });
}

test("file completion quotes spaces and preserves the rest of the line", () => {
  const { editor, buffer, press, type } = setup();
  buffer.setText("read  later");
  press("home", ...Array(5).fill("right"));
  type("@doc");
  assert.equal(editor.menu?.rows[0]?.label, "docs/user guide.md");
  press("tab");
  assert.equal(buffer.text(), 'read @"docs/user guide.md"  later');
  assert.equal(editor.menu, undefined);
});

test("command completion replaces the whole first line", () => {
  const { editor, buffer, press, submitted } = setup();
  buffer.setText("/he stale\nbody");
  press("ctrl+home", "right", "right", "right");
  assert.equal(editor.menu?.rows[0]?.detail, "Show help");
  press("enter");
  assert.equal(buffer.text(), "/help \nbody");
  assert.deepEqual(submitted, []);
});

test("agent completion inserts an agent mention", () => {
  const { buffer, type, press } = setup();
  type("ask @@re");
  press("tab");
  assert.equal(buffer.text(), "ask @@review ");
});

test("completion navigation wraps, escapes, and gives Tab back to the app", () => {
  const { editor, press, type } = setup();
  type("@src");
  press("up");
  assert.equal(editor.menu?.selected, 1);
  press("down");
  assert.equal(editor.menu?.selected, 0);
  press("escape");
  assert.equal(editor.menu, undefined);
  assert.equal(editor.handle(key("tab")), false);
  assert.equal(editor.handle(key("escape")), false);
});

test("injected matcher controls order, positions, and the eight-row cap", () => {
  const items = Array.from({ length: 11 }, (_, i) => "file" + i);
  const completer = new Completer({
    ...sources(), files: () => items, match: (query, labels) => {
      assert.equal(query, "F");
      return labels.map((item, score) => ({ item, score, positions: [0] }));
    },
  });
  const { editor, type } = setup({ completer });
  editor.buffer.insert("@");
  type("F");
  assert.equal(editor.menu?.rows.length, 8);
  assert.deepEqual(editor.menu?.rows[0], { label: "file10", detail: "", positions: [0] });
});

test("stash keeps the newest twenty drafts and persists pop", () => withFile(file => {
  const stash = new DraftStash(file);
  for (let i = 0; i < 21; i++) stash.push("draft " + i);
  const saved = new DraftStash(file);
  assert.equal(saved.list().length, 20);
  assert.equal(saved.list().at(-1), "draft 1");
  assert.equal(saved.pop(1), "draft 19");
  assert.equal(saved.pop(-1), undefined);
  assert.equal(new DraftStash(file).list()[1], "draft 18");
}));

test("ctrl+s stashes the expanded draft and clears the editor", () => {
  const { editor, buffer, paste, press } = setup();
  const input = "a".repeat(1001);
  paste(input);
  press("ctrl+s", "ctrl+s");
  assert.deepEqual(editor.stash.list(), [input]);
  assert.equal(buffer.isEmpty(), true);
});

test("leader+e invokes the external editor and its result can be undone", () => {
  const { buffer, type, press } = setup({ onExternalEditor: text => text + "\nexternal" });
  type("draft");
  press("ctrl+x", "e");
  assert.equal(buffer.text(), "draft\nexternal");
  press("ctrl+z");
  assert.equal(buffer.text(), "draft");
});

test("custom Keymap bindings route submit and external editor actions", () => {
  const { editor, type, press, submitted } = setup({
    keymap: new Keymap({ "input.submit": "f2" }), onExternalEditor: text => text,
  });
  assert.equal(editor.handle({ type: "focus", focused: true }), false);
  assert.equal(editor.handle(key("meta+left")), false);
  press("escape", "ctrl+x", "e");
  type("draft");
  assert.equal(editor.handle(key("enter")), false);
  press("f2");
  assert.deepEqual(submitted, ["draft"]);
});

test("empty prompt snapshot and muted hint", () => {
  const { editor } = setup();
  const { lines, cursor, screen } = draw(editor, 55);
  assert.deepEqual(lines, ["❯ Ask anything · @ to attach files · / for commands"]);
  assert.deepEqual(cursor, { x: 2, y: 0 });
  assert.equal(screen.get(2, 0)?.dim, true);
  assert.equal(screen.get(0, 0)?.fg, palette.style("accent").fg);
});

test("multi-line wrap snapshot preserves wide glyphs and indentation", () => {
  const { editor, buffer } = setup();
  buffer.setText("a界b👩‍💻\nend");
  const { lines, cursor } = draw(editor, 6);
  assert.deepEqual(lines, ["❯ a界b", "  👩‍💻", "  end"]);
  assert.deepEqual(cursor, { x: 5, y: 2 });
});

test("menu snapshot includes details, match highlighting and inversion", () => {
  const { editor, type } = setup();
  type("/he");
  const { lines, screen } = draw(editor, 26, 1);
  assert.deepEqual(lines, ["help  Show help", "❯ /he"]);
  assert.equal(screen.get(0, 0)?.bold, true);
  assert.equal(screen.get(2, 0)?.bold, undefined);
  assert.equal(screen.get(0, 0)?.inverse, true);
  assert.equal(screen.get(25, 0)?.inverse, true);
});

test("a clipped menu keeps the selected row visible", () => {
  const { editor, type, press } = setup();
  type("@src");
  press("down");
  assert.deepEqual(draw(editor, 24, 1).lines, ["src/app.test.ts", "❯ @src"]);
});

test("ASCII glyph snapshot", () => {
  const { editor, type } = setup({ unicode: false });
  type("draft");
  assert.deepEqual(draw(editor, 12).lines, ["> draft"]);
});

test("height caps at ten rows and scroll follows the cursor", () => {
  const { editor, buffer, press } = setup();
  buffer.setText(Array.from({ length: 13 }, (_, i) => String(i + 1)).join("\n"));
  assert.equal(editor.height(10), 10);
  const bottom = draw(editor, 10);
  assert.equal(bottom.lines[0], "❯ 4");
  assert.equal(bottom.lines.at(-1), "  13");
  assert.equal(bottom.cursor.y, 9);
  press("ctrl+home");
  assert.equal(draw(editor, 10).lines[0], "❯ 1");
});

test("the default scorer ranks a path-segment match above a match inside a word", () => {
  const { buffer } = setup();
  const completer = new Completer({ ...sources(), files: () => ["README.md", "src/add.ts"] });
  buffer.insert("fix @ad");
  assert.deepEqual(completer.suggest(buffer).map(row => row.label), ["src/add.ts", "README.md"]);
});

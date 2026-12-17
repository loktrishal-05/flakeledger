import test from "node:test";
import assert from "node:assert/strict";
import { ScreenBuffer } from "../src/tui/term/buffer.ts";
import { DEFAULT_KEYBINDS, Keymap } from "../src/tui/term/keymap.ts";
import type { KeyEvent } from "../src/tui/term/keys.ts";
import { nightShift, daybook } from "../src/tui/theme/builtin.ts";
import { Palette } from "../src/tui/theme/palette.ts";
import { Deferred, drawDialogFrame, type Dialog } from "../src/tui/app/dialogs/dialog.ts";
import { SelectDialog } from "../src/tui/app/dialogs/select.ts";
import { CommandPalette } from "../src/tui/app/dialogs/palette.ts";
import { modelDialog } from "../src/tui/app/dialogs/models.ts";
import { themeDialog } from "../src/tui/app/dialogs/themes.ts";
import { confirmDialog } from "../src/tui/app/dialogs/confirm.ts";
import { promptDialog } from "../src/tui/app/dialogs/prompt.ts";
import { helpDialog } from "../src/tui/app/dialogs/help.ts";
import { DialogStack } from "../src/tui/app/dialogs/stack.ts";

const palette = new Palette(nightShift, { color: "truecolor" });
type Surface = Pick<Dialog<unknown>, "draw" | "handle">;

function press(dialog: Surface, ...keys: string[]) {
  for (const key of keys) {
    const ctrl = key.startsWith("ctrl+");
    const name = ctrl ? key.slice(5) : key;
    const event: KeyEvent = { type: "key", name, ctrl, alt: false, meta: false, shift: false,
      sequence: key, text: name.length === 1 && !ctrl ? name : undefined };
    assert.ok(dialog.handle(event), key);
  }
}

function render(dialog: Surface, width = 80, height = 24) {
  const buf = new ScreenBuffer(width, height);
  dialog.draw(buf, { x: 0, y: 0, width, height }, palette);
  const lines = buf.toLines();
  return { text: lines.join("\n"), cell(label: string, offset = 0) {
    const y = lines.findIndex(line => line.includes(label));
    assert.ok(y >= 0, label);
    return buf.get(lines[y]!.indexOf(label) + offset, y)!;
  } };
}

test("centred frame preserves and dims wide backdrop cells", () => {
  for (const [width, height] of [[80, 24], [200, 60]] as const) {
    const buf = new ScreenBuffer(width, height);
    buf.write(0, 0, "界", { bold: true });
    const rect = drawDialogFrame(buf, { x: 0, y: 0, width, height },
      { title: "Frame", width: 40, height: 10, palette, footer: "hint" });
    const x = width / 2 - 20;
    const y = height / 2 - 5;
    assert.deepEqual(rect, { x: x + 2, y: y + 1, width: 36, height: 7 });
    assert.equal(buf.toLines()[y]!.indexOf("╭"), x);
    assert.equal(buf.get(x + 2, y)?.fg, nightShift.colors.accent);
    assert.ok(buf.get(1, 0)?.dim && buf.get(0, 0)?.bold);
    assert.equal(buf.get(0, 0)?.ch, "界");
  }
});

function inOrder(text: string, ...parts: string[]) {
  let start = 0;
  for (const part of parts) {
    const index = text.indexOf(part, start);
    assert.ok(index >= 0, part);
    start = index + part.length;
  }
}

function picker(unicode = true) {
  return new SelectDialog({ title: "Pick", placeholder: "Search", current: 0, unicode,
    items: Array.from({ length: 30 }, (_, value) => ({ value, label: "Alpha " + value,
      group: value < 3 ? "First" : "Others", disabled: value === 1 })) });
}

test("filter, highlight, clear and skip disabled entries", async () => {
  const dialog = picker();
  inOrder(render(dialog).text, "First", "● Alpha 0", "Others");
  press(dialog, "a", "h", "9");
  const filtered = render(dialog);
  assert.ok(filtered.cell("Alpha 9", 3).underline);
  assert.ok(!filtered.text.includes("Alpha 0"));
  press(dialog, "z", "enter");
  assert.match(render(dialog).text, /No matches/);
  press(dialog, "backspace", "ctrl+u", "down", "enter");
  assert.equal(await dialog.result, 2);
});

test("paging, scrolling, cancellation and ASCII symbols", async () => {
  const dialog = picker(false);
  const { text } = render(dialog);
  assert.doesNotMatch(text, /[─-╿●]/);
  inOrder(text, "+-", "* Alpha 0");
  press(dialog, "pagedown", "pageup", "end");
  assert.ok(render(dialog).cell("Alpha 29").inverse);
  press(dialog, "home", "ctrl+n", "ctrl+p");
  assert.ok(render(dialog).cell("Alpha 0").inverse);
  press(dialog, "escape");
  assert.equal(await dialog.result, undefined);
});

test("injected matcher determines which grapheme is highlighted", () => {
  const dialog = new SelectDialog({ title: "Custom", placeholder: "", items: [{ label: "abc", value: 1 }],
    match: () => [1] });
  press(dialog, "z");
  assert.ok(render(dialog).cell("abc", 1).underline);
});

test("palette expands chords and moves executed command to front of capped history", async () => {
  const ran: string[] = [];
  const recent = ["b", "a", "c", "d", "e"];
  const commands = ["session.new", ...recent].map(id => ({ id, title: "Run " + id,
    group: "Session" as const, run() { ran.push(id); } }));
  const dialog = new CommandPalette(commands, new Keymap(), recent);
  inOrder(render(dialog).text, "Recent", "Run b", "Run a", "Session", "Run session.new", "ctrl+x n");
  press(dialog, "end", "enter");
  await dialog.completion;
  assert.deepEqual(ran, ["session.new"]);
  assert.deepEqual(recent, ["session.new", "b", "a", "c", "d"]);
});

test("model grouping and key status", async () => {
  const dialog = modelDialog(["set", "missing", "not-needed"].map((keyStatus, i) =>
    ({ keyStatus, ref: "model" + i, current: i === 1, provider: i === 1 ? "Remote" : "Local" })));
  inOrder(render(dialog).text, "Local", "key set", "not needed", "Remote", "● model1", "no key");
  press(dialog, "enter");
  assert.equal(await dialog.result, "model1");
});

test("theme preview restores original on escape", async () => {
  const previews: string[] = [];
  const dialog = themeDialog([nightShift, daybook], nightShift.id, theme => previews.push(theme.id));
  press(dialog, "down", "escape");
  assert.deepEqual(previews, [daybook.id, nightShift.id]);
  assert.equal(await dialog.result, undefined);
});

test("confirm shortcuts, focus and failure colour", async () => {
  for (const [sequence, expected] of [["y", true], ["n", false], ["tab enter", true],
    ["left right enter", false], ["enter", false]] as const) {
    const dialog = confirmDialog({ title: "Delete", message: "Remove file?", danger: true });
    assert.equal(render(dialog).cell("Yes").fg, nightShift.colors.failure);
    press(dialog, ...sequence.split(" "));
    assert.equal(await dialog.result, expected);
  }
});

test("prompt validates and accepts a single pasted line", async () => {
  const dialog = promptDialog({ title: "Edit", label: "Name", initial: "👋",
    validate: value => value ? undefined : "Required" });
  press(dialog, "backspace", "enter");
  assert.match(render(dialog).text, /Required/);
  dialog.handle({ type: "paste", text: "Ada\nextra" });
  press(dialog, "enter");
  assert.equal(await dialog.result, "Ada");
});

test("scroll through every help binding", () => {
  const dialog = helpDialog(new Keymap());
  let text = render(dialog).text;
  for (const action of ["pagedown", "down", "end", "up", "pageup", "home"]) {
    press(dialog, action);
    text += render(dialog).text;
  }
  for (const action of Object.keys(DEFAULT_KEYBINDS)) assert.ok(text.includes(action), action);
  assert.match(text, /session.new +ctrl\+x n/);
});

test("stack draws both layers and dispatches only to top", async () => {
  const stack = new DialogStack();
  const bottom = picker();
  const first = stack.push(bottom);
  const second = stack.push(promptDialog({ title: "Overlay", label: "Input" }));
  inOrder(render(stack).text, "Pick", "Overlay");
  press(stack, "x", "escape");
  assert.equal(stack.top, bottom);
  assert.equal(await second, undefined);
  press(stack, "enter");
  assert.equal(await first, 0);
  assert.equal(stack.isOpen, false);
});

test("deferred settles once", async () => {
  const deferred = new Deferred<number>();
  deferred.resolve(1);
  deferred.resolve(2);
  assert.equal(await deferred.promise, 1);
});

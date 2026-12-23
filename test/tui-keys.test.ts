import test from "node:test";
import assert from "node:assert/strict";
import { createInterface } from "node:readline/promises";
import { PassThrough } from "node:stream";
import { InputDecoder, type InputEvent } from "../src/tui/term/keys.ts";
import { attachInput } from "../src/tui/term/stdin.ts";

const cases: [string, InputEvent][] = [];
function add(sequence: string, name: string, bits = 0, text?: string) {
  cases.push([sequence, { type: "key", sequence, name, ctrl: !!(bits & 4),
    alt: !!(bits & 2), shift: !!(bits & 1), meta: !!(bits & 8), ...(text && { text }) }]);
}
for (const value of ["a", "é", "中", "👍🏽", "👩‍💻", "e\u0301", "🇮🇳"]) add(value, value, 0, value);
add("A", "a", 1, "A");
add(" ", "space", 0, " ");
add("\r", "enter");
add("\t", "tab");
add("\b", "backspace");
add("\x7f", "backspace");
add("\x1b", "escape");
add("\x1b[Z", "tab", 1);
add("\x1bz", "z", 2);
add("\x1b\r", "enter", 2);
for (let i = 1; i <= 26; i++) {
  if (![8, 9, 13].includes(i)) add(String.fromCharCode(i), String.fromCharCode(96 + i), 4);
}
for (const prefix of ["\x1b[", "\x1bO"]) {
  for (const [suffix, name] of Object.entries({
    A: "up", B: "down", C: "right", D: "left", H: "home", F: "end",
    P: "f1", Q: "f2", R: "f3", S: "f4",
  })) add(prefix + suffix, name);
}
["home", "insert", "delete", "end", "pageup", "pagedown"].forEach((name, i) =>
  add("\x1b[" + (i + 1) + "~", name));
[11,12,13,14,15,17,18,19,20,21,23,24].forEach((n, i) => add("\x1b[" + n + "~", "f" + (i + 1)));
for (let i = 1; i <= 9; i++) add("\x1b[1;" + i + "A", "up", i - 1);
add("\x1b[13;2u", "enter", 1);
add("\x1b[9;3u", "tab", 2);
add("\x1b[127;5u", "backspace", 4);
add("\x1b[97;5u", "a", 4);
add("\x1b[97;1u", "a", 0, "a");
for (const suffix of ["999~", "?", "99999999;1u", "1;0A", "1;2;3A", "<2;3M", "9X"]) {
  add("\x1b[" + suffix, "unknown");
}
cases.push(["\x1b[I", { type: "focus", focused: true }], ["\x1b[O", { type: "focus", focused: false }],
  ["\x1b[200~ab\r\ncd\x1b[201~", { type: "paste", text: "ab\ncd" }]);
for (const [b, action] of [[0,"down"], [2,"up"], [32,"move"], [64,"wheel-up"], [65,"wheel-down"]] as const) {
  cases.push(["\x1b[<" + b + ";12;7" + (action === "up" ? "m" : "M"),
    { type: "mouse", action, x: 12, y: 7, button: b % 4 }]);
}

test("every split of " + cases.length + " terminal inputs", () => {
  for (const [input, expected] of cases) {
    for (let i = 0; i <= input.length; i++) {
      const decoder = new InputDecoder();
      assert.deepEqual([...decoder.feed(input.slice(0, i)), ...decoder.feed(input.slice(i)), ...decoder.flush()],
        [expected], JSON.stringify([input, i]));
    }
  }
});

test("paste across three chunks preserves embedded controls and resumes keys", () => {
  const decoder = new InputDecoder();
  assert.deepEqual(decoder.feed("\x1b[200~long text\r"), []);
  assert.deepEqual(decoder.feed("\n\x1b[A\x1b[20"), []);
  assert.equal(decoder.pending(), false);
  assert.deepEqual(decoder.feed("1~\r"), [{ type: "paste", text: "long text\n\x1b[A" },
    cases.find(([s]) => s === "\r")![1]]);
});

test("input works after a closed readline prompt left stdin paused", async () => {
  const stdin = new PassThrough();
  const prompt = createInterface({ input: stdin, output: new PassThrough() });
  prompt.close();
  assert.equal(stdin.isPaused(), true);
  const events: InputEvent[] = [];
  const detach = attachInput(stdin, batch => events.push(...batch));
  stdin.write("a");
  for (let i = 0; i < 50 && !events.length; i++) await new Promise(resolve => setTimeout(resolve, 10));
  detach();
  assert.equal(events.length, 1);
});

test("escape timeout, cancellation and raw mode", async () => {
  const modes: boolean[] = [];
  const stdin = Object.assign(new PassThrough(), {
    isTTY: true, isRaw: false, setRawMode(value: boolean) { modes.push(value); return this; },
  });
  const events: InputEvent[] = [];
  const detach = attachInput(stdin, batch => events.push(...batch), { escTimeoutMs: 5 });
  stdin.write("\x1b");
  assert.equal(events.length, 0);
  await new Promise(resolve => setTimeout(resolve, 20));
  stdin.write("\x1b");
  stdin.write("[A");
  stdin.write("\x1b");
  detach();
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.deepEqual(events.map(e => e.type === "key" && e.name), ["escape", "up"]);
  assert.deepEqual(modes, [true, false]);
});

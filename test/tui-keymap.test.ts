import test from "node:test";
import assert from "node:assert/strict";
import { InputDecoder } from "../src/tui/term/keys.ts";
import { Keymap } from "../src/tui/term/keymap.ts";

function decode(input: string) {
  const decoder = new InputDecoder();
  return [...decoder.feed(input), ...decoder.flush()][0]!;
}

test("leader, timeout, fallback and help", () => {
  const map = new Keymap();
  assert.deepEqual(map.conflicts(), []);
  assert.equal(map.describe("app.palette"), "Ctrl+P");
  assert.equal(map.describe("session.new"), "Ctrl+X N");
  assert.equal(map.describe("input.newline"), "Shift+Enter / Ctrl+J / Alt+Enter");
  assert.deepEqual(map.handle(decode("\x18"), 0), { pending: true });
  assert.equal(map.handle({ type: "resize" }, 1).pending, true);
  assert.deepEqual(map.handle(decode("n"), 1499), { action: "session.new", pending: false });
  map.handle(decode("\x18"), 2000);
  assert.deepEqual(map.handle(decode("n"), 3500), { pending: false });
  map.handle(decode("\x18"), 4000);
  assert.equal(map.handle(decode("\r"), 4001).action, "input.submit");
});

test("overrides, unbinding and normalized conflicts", () => {
  const map = new Keymap({ "app.palette": "alt+up", "app.help": "none",
    custom: "ctrl+y n" }, { leader: "ctrl+y" });
  assert.equal(map.describe("app.help"), "");
  assert.equal(map.handle(decode("\x10"), 0).action, undefined);
  assert.equal(map.handle(decode("\x1b[1;3A"), 1).action, "app.palette");
  assert.deepEqual(map.conflicts(), [{ binding: "ctrl+y n", actions: ["session.new", "custom"] }]);
  map.handle(decode("\x19"), 2);
  assert.equal(map.handle(decode("n"), 3).action, "custom");
});

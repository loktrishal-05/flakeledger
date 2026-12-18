import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { TOKENS, type Theme } from "../src/tui/theme/tokens.ts";

function luminance(hex: string) {
  function channel(offset: number) {
    const c = Number.parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

function contrast(a: string, b: string) {
  const x = luminance(a), y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

test("extra themes have unique IDs, complete colors and readable text", () => {
  const dir = new URL("../src/tui/theme/themes/", import.meta.url);
  const ids = new Set(["night-shift", "daybook"]);
  let lights = 0;
  const files = readdirSync(dir).filter(file => file.endsWith(".json"));
  assert.ok(files.length >= 6);
  for (const file of files) {
    const { id, name, variant, colors }: Theme = JSON.parse(readFileSync(new URL(file, dir), "utf8"));
    assert.equal(file, id + ".json");
    assert.ok(name.trim() && !ids.has(id), file);
    ids.add(id);
    assert.ok(variant === "dark" || variant === "light");
    if (variant === "light") lights++;
    assert.equal(Object.keys(colors).length, 25);
    for (const token of TOKENS) assert.match(colors[token], /^#[\da-f]{6}$/i, file + " " + token);
    assert.ok(contrast(colors.canvas, colors.textPrimary) >= 4.5, file);
    assert.ok(contrast(colors.canvas, colors.textMuted) >= 3, file);
  }
  assert.ok(lights >= 2);
});

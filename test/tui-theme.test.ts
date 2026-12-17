import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TOKENS } from "../src/tui/theme/tokens.ts";
import { daybook, nightShift } from "../src/tui/theme/builtin.ts";
import { checkTheme, contrastRatio, relativeLuminance } from "../src/tui/theme/contrast.ts";
import { loadThemes, resolveTheme } from "../src/tui/theme/load.ts";
import { Palette, symbols } from "../src/tui/theme/palette.ts";

test("both palettes are complete and meet WCAG thresholds", () => {
  assert.equal(TOKENS.length, 25);
  for (const theme of [nightShift, daybook]) {
    assert.deepEqual(Object.keys(theme.colors), TOKENS);
    assert.deepEqual(checkTheme(theme), []);
  }
  assert.equal(relativeLuminance("#FF0000"), 0.2126);
  assert.equal(contrastRatio("#000000", "#ffffff"), 21);
  assert.equal(contrastRatio("#010101", "#010101"), 1);
  const colors = { ...daybook.colors, textPrimary: "#AAAAAA", textMuted: "#FFFFFF" };
  assert.equal(checkTheme({ ...daybook, colors }).length, 2);
});

test("theme layers, inheritance, malformed files and fallback", t => {
  const dir = mkdtempSync(join(tmpdir(), "themes-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  function save(file: string, data: unknown) {
    writeFileSync(join(dir, file + ".json"), JSON.stringify(data));
  }
  save("custom", { ...daybook, id: "custom" });
  save("child", { id: "child", extends: "custom", colors: { accent: "#abcdef" } });
  save("override", { id: "daybook", extends: "daybook", colors: { rule: "#123456" } });
  save("missing", { id: "missing", variant: "dark", colors: {} });
  save("bad", { ...nightShift, variant: "invalid" });
  save("hex", { id: "hex", extends: "daybook", colors: { pass: "#abc" } });
  save("cycle", { id: "cycle", extends: "cycle", colors: {} });
  writeFileSync(join(dir, "broken.json"), "{");
  const { themes, warnings } = loadThemes({ dirs: [dir, join(dir, "absent")] });
  assert.equal(warnings.length, 5);
  assert.deepEqual(themes.get("child")?.colors, { ...daybook.colors, accent: "#abcdef" });
  assert.equal(resolveTheme("daybook", themes).theme.colors.rule, "#123456");
  assert.equal(themes.get("custom")?.colors.rule, daybook.colors.rule);
  const fallback = resolveTheme("missing", themes);
  assert.equal(fallback.theme, nightShift);
  assert.match(fallback.warning ?? "", /night-shift/);
});

test("palette passes hex to B03 and preserves emphasis without colour", () => {
  for (const color of ["truecolor", "256", "16"] as const) {
    assert.deepEqual(new Palette(daybook, { color }).style("pass", { italic: true }),
      { fg: "#216B3A", italic: true });
  }
  const mono = new Palette(daybook, { color: "none" });
  for (const token of ["failure", "blocked", "runnerError"] as const) {
    assert.deepEqual(mono.style(token), { bold: true });
  }
  for (const token of ["accent", "focus"] as const) {
    assert.deepEqual(mono.style(token), { underline: true });
  }
  assert.deepEqual(mono.style("textMuted"), { dim: true });
  assert.deepEqual(mono.style("pass", { bg: "#ffffff", fg: "#000000", italic: true }), { italic: true });
});

test("attempt marks have ASCII equivalents", () => {
  assert.deepEqual(Object.values(symbols({ unicode: false })), [".", "x", "!", "o", ">", "OK", "#", "?"]);
  assert.deepEqual(Object.values(symbols({ unicode: true })), ["·", "×", "!", "○", "▶", "✓", "■", "?"]);
});

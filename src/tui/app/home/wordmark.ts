import glyphs from "./wordmark.json" with { type: "json" };
import { stringWidth } from "../../term/width.ts";
import type { Palette } from "../../theme/palette.ts";
import type { Line } from "../../ui/text.ts";

const letters: Readonly<Partial<Record<string, readonly string[]>>> = glyphs;

function rows(text: string) {
  const blocks = Array.from(text.toUpperCase(), letter => letters[letter] ?? ["   ", "   ", "   "]);
  return [0, 1, 2].map(row => blocks.map(block => block[row]).join(" "));
}

export function renderWordmark(text: string, palette: Palette, unicode = true): Line[] {
  const style = palette.style("textPrimary", { bold: true });
  return rows(text).map(row => [{ text: unicode ? row : row.replace(/[^ ]/g, "#"), style }]);
}

export function wordmarkWidth(text: string) {
  return stringWidth(rows(text)[0]!);
}

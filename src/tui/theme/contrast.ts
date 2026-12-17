import { parseHex } from "../term/color.ts";
import type { Theme } from "./tokens.ts";

function linear(channel: number) {
  const c = channel / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

export function relativeLuminance(hex: string) {
  const [r, g, b] = parseHex(hex);
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

export function contrastRatio(a: string, b: string) {
  const x = relativeLuminance(a), y = relativeLuminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

export function checkTheme({ colors }: Theme) {
  const warnings: string[] = [];
  for (const [token, minimum] of [["textPrimary", 4.5], ["textMuted", 3]] as const) {
    if (contrastRatio(colors[token], colors.canvas) < minimum) {
      warnings.push(token + " on canvas falls below " + minimum + ":1");
    }
  }
  return warnings;
}

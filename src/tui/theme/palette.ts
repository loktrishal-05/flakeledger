import type { Style } from "../term/buffer.ts";
import type { Capabilities } from "../term/caps.ts";
import type { Theme, Token } from "./tokens.ts";

const emphasis: Partial<Record<Token, Style>> = {
  failure: { bold: true }, blocked: { bold: true }, runnerError: { bold: true },
  accent: { underline: true }, focus: { underline: true }, textMuted: { dim: true },
};

export class Palette {
  private readonly colors?: Theme["colors"];

  constructor(theme: Theme, caps: Pick<Capabilities, "color">) {
    if (caps.color !== "none") this.colors = theme.colors;
  }

  style(token: Token, extra: Style = {}): Style {
    // B03 converts hex to the terminal depth when emitting SGR.
    if (this.colors) return { ...extra, fg: this.colors[token] };
    const attributes = { ...extra, ...emphasis[token] };
    delete attributes.fg;
    delete attributes.bg;
    return attributes;
  }
}

export function symbols({ unicode }: Pick<Capabilities, "unicode">) {
  return unicode
    ? { pass: "·", fail: "×", error: "!", pending: "○", active: "▶", verified: "✓", blocked: "■", unknown: "?" }
    : { pass: ".", fail: "x", error: "!", pending: "o", active: ">", verified: "OK", blocked: "#", unknown: "?" };
}

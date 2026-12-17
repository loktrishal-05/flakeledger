import type { Rect, ScreenBuffer, Style } from "../term/buffer.ts";
import { glyphs, stringWidth } from "../term/width.ts";

export type Span = { text: string; style?: Style };
export type Line = Span[];
export type Align = "left" | "center" | "right";
type Unit = { ch: string; w: number; style?: Style };

function combine(units: Unit[]): Line {
  const line: Line = [];
  for (const { ch, style } of units) {
    const last = line.at(-1);
    if (last && last.style === style) last.text += ch;
    else line.push(style ? { text: ch, style } : { text: ch });
  }
  return line;
}

function paragraph(units: Unit[], width: number, hard: boolean): Line[] {
  if (!units.length) return [[]];
  const indent = units.slice(0, Math.max(0, units.findIndex(u => u.ch !== " ")));
  const lines: Line[] = [];
  let start = 0;
  while (start < units.length) {
    const prefix = start && indent.length + units[start]!.w <= width ? indent : [];
    let end = start, used = prefix.length, space = -1;
    while (end < units.length) {
      const u = units[end]!;
      if (u.ch === " " && end > Math.max(start, indent.length)) space = end;
      if (used + u.w > width) break;
      used += u.w;
      end++;
    }
    if (!hard && end < units.length && space >= 0) end = space;
    end = Math.max(start + 1, end);
    lines.push(combine(prefix.concat(units.slice(start, end))));
    start = end;
    if (!hard) while (units[start]?.ch === " ") start++;
  }
  return lines;
}

export function wrapSpans(line: Line, width: number, { hard = false } = {}): Line[] {
  if (width <= 0) return [];
  const result: Line[] = [];
  let units: Unit[] = [];
  for (const { text, style } of line) {
    for (const [i, part] of text.split("\n").entries()) {
      if (i) {
        result.push(...paragraph(units, width, hard));
        units = [];
      }
      for (const g of glyphs(part)) units.push({ ...g, style });
    }
  }
  return result.concat(paragraph(units, width, hard));
}

export function wrap(text: string, width: number, options: { hard?: boolean } = {}) {
  return wrapSpans([{ text }], width, options).map(line => line.map(s => s.text).join(""));
}

export function fit(line: Line, width: number) {
  if (width <= 0) return [];
  if (line.reduce((n, s) => n + stringWidth(s.text), 0) <= width) return line;
  const units: Unit[] = [];
  let left = width - 1;
  for (const { text, style } of line) {
    for (const g of glyphs(text)) {
      if (left < g.w) return combine([...units, { ch: "…", w: 1, style }]);
      units.push({ ...g, style });
      left -= g.w;
    }
  }
  return line;
}

export function drawLine(buf: ScreenBuffer, x: number, y: number, line: Line, width: number) {
  const end = x + width;
  for (const span of line) {
    const next = buf.write(x, y, span.text, span.style, end - x);
    if (next >= end || next - x < stringWidth(span.text)) break;
    x = next;
  }
}

export function drawText(buf: ScreenBuffer, r: Rect, lines: Line[],
  { align = "left", ellipsis = false }: { align?: Align; ellipsis?: boolean } = {}) {
  if (r.width <= 0) return;
  lines.slice(0, r.height).forEach((line, i) => {
    const shown = ellipsis ? fit(line, r.width) : line;
    const gap = Math.max(0, r.width - shown.reduce((n, s) => n + stringWidth(s.text), 0));
    let offset = 0;
    if (align === "right") offset = gap;
    if (align === "center") offset = Math.trunc(gap / 2);
    drawLine(buf, r.x + offset, r.y + i, shown, r.width - offset);
  });
}

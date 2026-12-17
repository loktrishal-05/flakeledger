import { glyphs } from "./width.ts";

export type Style = {
  fg?: string;
  bg?: string;
  bold?: boolean;
  dim?: boolean;
  italic?: boolean;
  underline?: boolean;
  inverse?: boolean;
  strike?: boolean;
  link?: string;
};
export type Cell = Style & { ch: string; w: 0 | 1 | 2 };
export type Rect = { x: number; y: number; width: number; height: number };

export function styleKey(s: Style) {
  return JSON.stringify([s.fg, s.bg, !!s.bold, !!s.dim, !!s.italic, !!s.underline,
    !!s.inverse, !!s.strike, s.link]);
}

const blank: Cell = Object.freeze({ ch: " ", w: 1 });

function erasePair(row: Cell[], x: number) {
  if (row[x]?.w === 0) row[x - 1] = blank;
  if (row[x]?.w === 2) row[x + 1] = blank;
}

export class ScreenBuffer {
  width: number;
  height: number;
  private rows: Cell[][] = [];

  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
    this.clear();
  }

  clear() {
    this.rows = Array.from({ length: this.height }, () => Array<Cell>(this.width).fill(blank));
  }

  resize(width: number, height: number) {
    const old = this.rows;
    this.width = width;
    this.height = height;
    this.clear();
    this.rows.forEach((row, y) => {
      const source = old[y];
      if (!source) return;
      for (let x = 0; x < Math.min(width, source.length); x++) {
        if (x + source[x]!.w <= width) row[x] = source[x]!;
      }
    });
  }

  get(x: number, y: number) {
    return this.rows[y]?.[x];
  }

  private put(x: number, y: number, ch: string, w: 1 | 2, style: Style) {
    const row = this.rows[y];
    if (!row || x < 0 || x + w > this.width) return;
    erasePair(row, x);
    if (w === 2) {
      erasePair(row, x + 1);
      row[x + 1] = { ...style, ch: "", w: 0 };
    }
    row[x] = { ...style, ch, w };
  }

  set(x: number, y: number, ch: string, style: Style = {}) {
    const glyph = glyphs(ch).next().value;
    if (glyph) this.put(x, y, glyph.ch, glyph.w, style);
  }

  write(x: number, y: number, text: string, style: Style = {}, clipWidth = this.width - x) {
    const end = Math.min(this.width, x + clipWidth);
    for (const { ch, w } of glyphs(text)) {
      if (x + w > end) break;
      this.put(x, y, ch, w, style);
      x += w;
    }
    return Math.max(0, Math.min(x, this.width));
  }

  fill(rect: Rect, ch: string, style: Style = {}) {
    const glyph = glyphs(ch).next().value;
    if (!glyph) return;
    const right = Math.min(this.width, rect.x + rect.width);
    const bottom = Math.min(this.height, rect.y + rect.height);
    for (let y = Math.max(0, rect.y); y < bottom; y++) {
      for (let x = Math.max(0, rect.x); x + glyph.w <= right; x += glyph.w) {
        this.put(x, y, glyph.ch, glyph.w, style);
      }
    }
  }

  toLines() {
    return this.rows.map(row => row.map(cell => cell.ch).join(""));
  }

  toStyledLines() {
    return this.rows.map(row => row.map(cell => ({ ...cell })));
  }

  clone() {
    const copy = new ScreenBuffer(this.width, this.height);
    copy.rows = this.rows.map(row => row.slice());
    return copy;
  }
}

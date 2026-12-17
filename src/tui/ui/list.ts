import type { Rect, ScreenBuffer, Style } from "../term/buffer.ts";
import { glyphs } from "../term/width.ts";
import { drawLine, type Line } from "./text.ts";
import { merge } from "./style.ts";

type Item = Line | { line: Line; matches: readonly number[] };

function highlight(item: Item, base: Style, match: Style): Line {
  const line = Array.isArray(item) ? item : item.line;
  const positions = new Set(Array.isArray(item) ? [] : item.matches);
  let index = 0;
  const result: Line = [];
  for (const span of line) {
    const style = merge(span.style, base);
    for (const { ch } of glyphs(span.text)) {
      result.push({ text: ch, style: positions.has(index++) ? merge(style, match) : style });
    }
  }
  return result;
}

export class SelectList<T> {
  items: T[];
  selected = 0;
  private query = "";
  private top = 0;
  private height = 1;
  private label: (item: T) => string;
  selectedStyle: Style = { inverse: true };
  matchStyle: Style = { underline: true };

  constructor(items: T[], label: (item: T) => string = String) {
    this.items = items;
    this.label = label;
  }

  get filter() { return this.query; }
  set filter(value: string) {
    this.query = value;
    this.selected = this.top = 0;
  }

  get filtered() {
    const query = this.query.toLowerCase();
    return query ? this.items.filter(item => this.label(item).toLowerCase().includes(query)) : this.items;
  }

  move(delta: number) {
    const n = this.filtered.length;
    this.selected = n ? ((this.selected + delta) % n + n) % n : 0;
  }

  page(delta: number) { this.move(delta * this.height); }
  pageUp() { this.page(-1); }
  pageDown() { this.page(1); }

  // Indices refer to filtered items. Matches are zero-based grapheme positions.
  draw(buf: ScreenBuffer, r: Rect, renderItem: (item: T, selected: boolean, index: number) => Item) {
    if (r.height <= 0) return;
    this.height = r.height;
    const items = this.filtered;
    this.selected = Math.max(0, Math.min(this.selected, items.length - 1));
    this.top = Math.max(0, this.selected - r.height + 1, Math.min(this.top, this.selected, items.length - r.height));
    buf.fill(r, " ");
    items.slice(this.top, this.top + r.height).forEach((item, row) => {
      const index = row + this.top;
      const selected = index === this.selected;
      const style = selected ? this.selectedStyle : {};
      const y = r.y + row;
      if (selected) buf.fill({ ...r, y, height: 1 }, " ", style);
      drawLine(buf, r.x, y, highlight(renderItem(item, selected, index), style, this.matchStyle), r.width);
    });
  }
}

import type { Rect, ScreenBuffer } from "../term/buffer.ts";

type Source = {
  count(): number;
  measure(index: number, width: number): number;
  render(index: number, buf: ScreenBuffer, rect: Rect, clipTop: number): void;
  ascii?: boolean;
  follow?: boolean;
};

function firstVisible(ends: number[], offset: number) {
  let low = 0, high = ends.length;
  while (low < high) {
    const mid = Math.trunc((low + high) / 2);
    if (ends[mid]! <= offset) low = mid + 1;
    else high = mid;
  }
  return low;
}

export class ScrollView {
  private source: Source;
  private cache = new Map<number, { heights: number[]; ends: number[] }>();
  private offset = 0;
  private limit = 0;
  private pageSize = 1;
  follow: boolean;

  constructor(source: Source) {
    this.source = source;
    this.follow = source.follow ?? true;
  }

  invalidate(index?: number) {
    if (index === undefined) this.cache.clear();
    else for (const { heights, ends } of this.cache.values()) {
      delete heights[index];
      ends.length = Math.min(index, ends.length);
    }
  }

  private layout(width: number) {
    const count = this.source.count();
    const data = this.cache.get(width) ?? { heights: [], ends: [] };
    this.cache.set(width, data);
    const { heights, ends } = data;
    if (ends.length > count) ends.length = heights.length = count;
    for (let i = ends.length; i < count; i++) {
      const height = heights[i] ??= Math.max(0, Math.trunc(this.source.measure(i, width)));
      ends.push((ends.at(-1) ?? 0) + height);
    }
    return ends;
  }

  scrollBy(n: number) {
    this.offset = Math.max(0, Math.min(this.limit, this.offset + Math.trunc(n)));
    this.follow = this.offset === this.limit;
  }

  scrollToBottom() {
    this.follow = true;
    this.offset = this.limit;
  }

  pageUp() { this.scrollBy(-this.pageSize); }
  pageDown() { this.scrollBy(this.pageSize); }

  draw(buf: ScreenBuffer, r: Rect) {
    if (r.width <= 0 || r.height <= 0) return;
    this.pageSize = r.height;
    let ends = this.layout(r.width);
    const overflow = (ends.at(-1) ?? 0) > r.height;
    const width = r.width - Number(overflow);
    if (overflow && width) ends = this.layout(width);
    this.limit = Math.max(0, (ends.at(-1) ?? 0) - r.height);
    if (this.follow) this.offset = this.limit;
    else this.scrollBy(0);
    let y = r.y;
    const bottom = y + r.height;
    for (let i = firstVisible(ends, this.offset); width && i < ends.length && y < bottom; i++) {
      const clip = Math.max(0, this.offset - (ends[i - 1] ?? 0));
      const height = Math.min(bottom, r.y + ends[i]! - this.offset) - y;
      if (height) this.source.render(i, buf, { x: r.x, y, width, height }, clip);
      y += height;
    }
    if (this.limit) this.bar(buf, r);
  }

  private bar(buf: ScreenBuffer, r: Rect) {
    const size = Math.max(1, Math.trunc(r.height ** 2 / (this.limit + r.height)));
    const top = Math.round((r.height - size) * this.offset / this.limit);
    const column = { ...r, x: r.x + r.width - 1, width: 1 };
    buf.fill(column, this.source.ascii ? "|" : "│");
    buf.fill({ ...column, y: r.y + top, height: size }, this.source.ascii ? "#" : "┃");
  }
}

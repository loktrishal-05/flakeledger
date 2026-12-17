import type { Rect } from "../term/buffer.ts";
export type { Rect };
export type Size = number | { fr: number; min?: number; max?: number };

export function inset(r: Rect, { top = 0, right = 0, bottom = 0, left = 0 } = {}) {
  return { x: r.x + left, y: r.y + top, width: Math.max(0, r.width - left - right),
    height: Math.max(0, r.height - top - bottom) };
}

function allocate(length: number, sizes: readonly Size[]) {
  let remaining = length;
  const parts = sizes.map(size => {
    const spec = typeof size === "number" ? { min: size, max: size, fr: 0 } : size;
    const value = Math.min(remaining, Math.max(0, spec.min ?? 0));
    remaining -= value;
    return { value, max: spec.max ?? Infinity, weight: spec.fr };
  });
  // Redistribute capped shares before rounding cumulative boundaries.
  while (remaining > 0) {
    const open = parts.filter(p => p.weight > 0 && p.value < p.max);
    if (!open.length) break;
    const unit = remaining / open.reduce((sum, p) => sum + p.weight, 0);
    const capped = open.filter(p => p.value + unit * p.weight >= p.max);
    if (!capped.length) {
      for (const p of open) p.value += unit * p.weight;
      break;
    }
    for (const p of capped) {
      remaining -= p.max - p.value;
      p.value = p.max;
    }
  }
  return parts;
}

function split(r: Rect, sizes: readonly Size[], rows: boolean) {
  let end = 0;
  return allocate(rows ? r.height : r.width, sizes).map(({ value }) => {
    const start = Math.round(end);
    end += value;
    const size = Math.round(end) - start;
    return rows ? { ...r, y: r.y + start, height: size } : { ...r, x: r.x + start, width: size };
  });
}

export const splitRows = (r: Rect, sizes: readonly Size[]) => split(r, sizes, true);
export const splitCols = (r: Rect, sizes: readonly Size[]) => split(r, sizes, false);

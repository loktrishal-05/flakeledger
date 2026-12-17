import type { Rect, ScreenBuffer, Style } from "../term/buffer.ts";
import { inset } from "./rect.ts";
import { drawText, type Align, type Line } from "./text.ts";
import { merge } from "./style.ts";

const borders = {
  single: "┌┐└┘─│", round: "╭╮╰╯─│", heavy: "┏┓┗┛━┃", double: "╔╗╚╝═║", ascii: "++++-|",
};

type Options = { border: keyof typeof borders | "none"; style?: Style;
  title?: Line; titleAlign?: Align; footer?: Line };

export function drawBox(buf: ScreenBuffer, r: Rect, opts: Options) {
  if (opts.border === "none") return r;
  const inner = inset(r, { top: 1, bottom: 1, left: 1, right: 1 });
  if (!r.width || !r.height) return inner;
  const chars = borders[opts.border];
  const right = r.x + r.width - 1;
  for (const x of [r.x, right]) buf.fill({ ...inner, x, width: 1 }, chars[5]!, opts.style);
  function edge(y: number, index: number, label: Line = []) {
    const band = { ...inner, y, height: 1 };
    buf.fill(band, chars[4]!, opts.style);
    buf.set(r.x, y, chars[index]!, opts.style);
    if (right > r.x) buf.set(right, y, chars[index + 1]!, opts.style);
    const line = label.map(s => ({ text: s.text, style: merge(opts.style, s.style) }));
    drawText(buf, band, [line], { align: opts.titleAlign, ellipsis: true });
  }
  edge(r.y, 0, opts.title);
  if (r.height > 1) edge(r.y + r.height - 1, 2, opts.footer);
  return inner;
}

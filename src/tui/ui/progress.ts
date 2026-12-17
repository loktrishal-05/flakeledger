import type { ScreenBuffer, Style } from "../term/buffer.ts";

type Options = { style?: Style; emptyStyle?: Style; ascii?: boolean };

export function drawProgress(buf: ScreenBuffer, x: number, y: number, width: number,
  done: number, total: number, { style, emptyStyle, ascii }: Options = {}) {
  const ratio = total > 0 ? Math.max(0, Math.min(1, done / total)) : 0;
  const blocks = ascii ? "#" : "▏▎▍▌▋▊▉█";
  const units = Math.round(width * ratio * blocks.length);
  for (let i = 0; i < width; i++) {
    const filled = Math.min(blocks.length, units - i * blocks.length);
    if (filled > 0) buf.set(x + i, y, blocks[filled - 1]!, style);
    else buf.set(x + i, y, ascii ? "-" : " ", emptyStyle);
  }
  return done + "/" + total;
}

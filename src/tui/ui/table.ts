import type { Rect, ScreenBuffer } from "../term/buffer.ts";
import { splitCols } from "./rect.ts";
import { drawText, type Line, type Align } from "./text.ts";

type Column = { title: string | Line; width?: number | { fr: number }; align?: Align };

export function drawTable(buf: ScreenBuffer, r: Rect, { columns, rows }: { columns: Column[]; rows: Line[][] }) {
  if (r.height < 1) return;
  if (r.height > 1) buf.fill({ ...r, y: r.y + 1, height: 1 }, "─");
  const width = Math.max(0, r.width - columns.length + 1);
  const cells = splitCols({ ...r, width }, columns.map(c => c.width ?? { fr: 1 }));
  columns.forEach(({ title, align }, i) => {
    const cell = cells[i]!;
    const header = typeof title === "string" ? [{ text: title, style: { bold: true } }] : title;
    const body = rows.slice(0, Math.max(0, r.height - 2)).map(row => row[i] ?? []);
    drawText(buf, { ...cell, x: cell.x + i }, [header, [], ...body], { align, ellipsis: true });
  });
}

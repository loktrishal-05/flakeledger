import type { Rect, ScreenBuffer, Style } from "../term/buffer.ts";
import { drawText } from "./text.ts";

type Kind = "info" | "success" | "warn" | "error";
type Toast = { text: string; kind: Kind; ttlMs?: number };

export class ToastQueue {
  private entries: (Toast & { expires: number })[] = [];

  push({ text, kind, ttlMs = 4000 }: Toast, now = Date.now()) {
    this.entries.push({ text, kind, expires: now + ttlMs });
    this.entries = this.entries.slice(-3);
  }

  active(now: number) {
    this.entries = this.entries.filter(t => t.expires > now);
    return this.entries;
  }

  draw(buf: ScreenBuffer, r: Rect, now: number, theme: Partial<Record<Kind, Style>>) {
    const lines = this.active(now).map(t => [{ text: t.text, style: theme[t.kind] }]);
    drawText(buf, r, lines, { align: "right", ellipsis: true });
  }
}

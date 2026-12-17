import type { Rect, ScreenBuffer } from "../../term/buffer.ts";
import type { InputEvent } from "../../term/keys.ts";
import { glyphs, sliceByWidth, stringWidth } from "../../term/width.ts";
import type { Palette } from "../../theme/palette.ts";
import { drawBox } from "../../ui/box.ts";
import { inset } from "../../ui/rect.ts";

export type Dialog<T> = {
  draw(buf: ScreenBuffer, rect: Rect, palette: Palette): void;
  handle(event: InputEvent): boolean;
  result: Promise<T | undefined>;
  readonly closed?: boolean;
};

export class Deferred<T> {
  private readonly pending = Promise.withResolvers<T>();
  readonly promise = this.pending.promise;
  closed = false;

  resolve(value: T) {
    if (this.closed) return;
    this.closed = true;
    this.pending.resolve(value);
  }
}

type Frame = {
  title: string; width: number; height: number; palette: Palette;
  footer?: string; unicode?: boolean; showEsc?: boolean;
};

function dim(buf: ScreenBuffer, r: Rect) {
  for (let y = r.y; y < r.y + r.height; y++) {
    for (let x = r.x; x < r.x + r.width; x++) {
      const cell = buf.get(x, y);
      if (cell?.w && !cell.dim) buf.set(x, y, cell.ch, { ...cell, dim: true });
    }
  }
}

export function drawDialogFrame(buf: ScreenBuffer, screen: Rect, opts: Frame) {
  dim(buf, screen);
  const width = Math.min(opts.width, screen.width);
  const height = Math.min(opts.height, screen.height);
  const box = { width, height,
    x: screen.x + Math.floor((screen.width - width) / 2),
    y: screen.y + Math.floor((screen.height - height) / 2) };
  const p = opts.palette;
  buf.fill(box, " ");
  const inner = drawBox(buf, box, {
    border: opts.unicode === false ? "ascii" : "round", style: p.style("rule"),
  });
  const body = inset(inner, { left: 1, right: 1, bottom: opts.footer ? 1 : 0 });
  const hint = opts.showEsc !== false && body.width >= 9;
  const muted = p.style("textMuted", { dim: true });
  if (height && body.width) {
    buf.write(body.x, box.y, opts.title, p.style("accent", { bold: true }), body.width - (hint ? 4 : 0));
    if (hint) buf.write(body.x + body.width - 3, box.y, "esc", muted);
    if (opts.footer && inner.height) buf.write(body.x, body.y + body.height, opts.footer, muted, body.width);
  }
  return body;
}

export abstract class Modal<T> implements Dialog<T> {
  protected readonly done = new Deferred<T | undefined>();
  readonly result = this.done.promise;
  get closed() { return this.done.closed; }
  abstract draw(buf: ScreenBuffer, rect: Rect, palette: Palette): void;
  protected abstract input(event: InputEvent): boolean;
  protected cancel() {}

  handle(event: InputEvent) {
    if (this.closed) return false;
    if (event.type !== "key" || event.name !== "escape") return this.input(event);
    this.cancel();
    this.done.resolve(undefined);
    return true;
  }
}

export function edit(value: string, event: InputEvent) {
  if (event.type === "paste") return value + event.text.split(/[\r\n]/, 1)[0];
  if (event.type !== "key") return;
  if (event.ctrl) return event.name === "u" ? "" : undefined;
  if (event.name === "backspace") return [...glyphs(value)].slice(0, -1).map(g => g.ch).join("");
  if (event.text && !event.alt && !event.meta) return value + event.text;
}

export function tail(value: string, width: number) {
  return sliceByWidth(value, Math.max(0, stringWidth(value) - width), width);
}

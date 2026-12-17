import { ScreenBuffer, styleKey, type Cell, type Style } from "./buffer.ts";
import type { Capabilities, Depth } from "./caps.ts";
import { fg, bg, parseHex } from "./color.ts";

const esc = "\x1b";
const csi = esc + "[";
const reset = csi + "0m";
const cup = (x: number, y: number) => csi + (y + 1) + ";" + (x + 1) + "H";
const mode = (id: number, on: boolean) => csi + "?" + id + (on ? "h" : "l");
const link = (url = "") => esc + "]8;;" + url.replace(/\p{Cc}/gu, "") + esc + "\\";

function sgr(s: Style, depth: Depth) {
  const flags = [s.bold && 1, s.dim && 2, s.italic && 3, s.underline && 4,
    s.inverse && 7, s.strike && 9].filter(Boolean);
  let result = flags.length ? csi + flags.join(";") + "m" : "";
  if (s.fg) result += fg(parseHex(s.fg), depth);
  if (s.bg) result += bg(parseHex(s.bg), depth);
  return result;
}

function same(a: Cell | undefined, b: Cell) {
  return a === b || (a?.ch === b.ch && a.w === b.w && styleKey(a) === styleKey(b));
}

const space: Cell = { ch: " ", w: 1 };

function* changes(prev: ScreenBuffer | null, next: ScreenBuffer) {
  for (let y = 0; y < next.height; y++) {
    const end = next.width - Number(y === next.height - 1);
    for (let x = 0; x < end; x++) {
      const cell = next.get(x, y)!;
      if (!cell.w || same(prev?.get(x, y), cell)) continue;
      // A wide glyph at the protected corner would also occupy the final column.
      yield { x, y, cell: x + cell.w > end ? space : cell };
    }
  }
}

export function diffFrames(prev: ScreenBuffer | null, next: ScreenBuffer, depth: Depth) {
  if (prev?.width !== next.width || prev.height !== next.height) prev = null;
  let out = "", cx = -1, cy = -1, active = "", key = styleKey({});
  let url: string | undefined;
  for (const { x, y, cell } of changes(prev, next)) {
    if (url && url !== cell.link) out += link();
    if (cx !== x || cy !== y) out += cup(x, y);
    const nextKey = styleKey(cell);
    if (key !== nextKey) {
      const codes = sgr(cell, depth);
      if (active !== codes) out += reset + codes;
      active = codes;
      key = nextKey;
    }
    if (cell.link && url !== cell.link) out += link(cell.link);
    url = cell.link;
    out += cell.ch;
    cx = x + cell.w;
    cy = y;
  }
  return out + (url ? link() : "") + (active ? reset : "");
}

type Options = { write: (text: string) => void; caps: Pick<Capabilities, "color" | "syncOutput"> };
type Cursor = { x: number; y: number };

export class Renderer {
  private options: Options;
  private modes: number[] = [];
  private previous: ScreenBuffer | null = null;
  private visible = false;

  constructor(options: Options) {
    this.options = options;
  }

  start({ altScreen = true, mouse = false } = {}) {
    if (this.modes.length) return;
    this.modes = [2004, 1004];
    if (mouse) this.modes.push(1000, 1006);
    const enter = this.modes.map(id => mode(id, true)).join("");
    if (altScreen) this.modes.unshift(1049);
    this.options.write((altScreen ? mode(1049, true) : "") + mode(25, false) + enter);
  }

  frame(buffer: ScreenBuffer, cursor?: Cursor) {
    const { caps, write } = this.options;
    let out = diffFrames(this.previous, buffer, caps.color);
    if (this.visible && (out || !cursor)) out = mode(25, false) + out;
    if (cursor) out += cup(cursor.x, cursor.y) + mode(25, true);
    if (!out) return;
    write(caps.syncOutput ? mode(2026, true) + out + mode(2026, false) : out);
    this.visible = !!cursor;
    this.previous = buffer.clone();
  }

  stop() {
    if (!this.modes.length) return;
    const leave = this.modes.reverse().map(id => mode(id, false)).join("");
    this.modes = [];
    this.previous = null;
    this.visible = false;
    this.options.write(leave + reset + mode(25, true));
  }
}

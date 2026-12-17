import { ScreenBuffer, type Style } from "./buffer.ts";

const flags = new Map<number, keyof Style>([
  [1, "bold"], [2, "dim"], [3, "italic"], [4, "underline"], [7, "inverse"], [9, "strike"],
]);

export class VirtualTerminal {
  buffer: ScreenBuffer;
  modes = new Set([25]);
  x = 0;
  y = 0;
  private main?: ScreenBuffer;
  private style: Style = {};
  private url?: string;

  constructor(width: number, height: number) {
    this.buffer = new ScreenBuffer(width, height);
  }

  private mode(id: number, enabled: boolean) {
    if (enabled) this.modes.add(id);
    else this.modes.delete(id);
    if (id !== 1049) return;
    if (enabled) {
      this.main = this.buffer;
      this.buffer = new ScreenBuffer(this.main.width, this.main.height);
    } else if (this.main) {
      this.buffer = this.main;
      this.main = undefined;
    }
  }

  private sgr(args: number[]) {
    while (args.length) {
      const code = args.shift()!;
      const flag = flags.get(code);
      if (code === 0) this.style = {};
      else if (flag) Object.assign(this.style, { [flag]: true });
      else if (code === 38 || code === 48) {
        const color = args.shift() === 2
          ? "#" + args.splice(0, 3).map(n => n.toString(16).padStart(2, "0")).join("")
          : String(args.shift());
        this.style[code === 38 ? "fg" : "bg"] = color;
      } else {
        const base = code >= 90 ? code - 60 : code;
        this.style[base >= 40 ? "bg" : "fg"] = String(base % 10 + (code >= 90 ? 8 : 0));
      }
    }
  }

  private control(params: string, end: string) {
    if (params.startsWith("?")) {
      this.mode(Number(params.slice(1)), end === "h");
      return;
    }
    const args = params.split(";").map(Number);
    if (end === "m") this.sgr(args);
    if (end === "H") {
      this.y = (args[0] || 1) - 1;
      this.x = (args[1] || 1) - 1;
    }
  }

  write(text: string) {
    let i = 0;
    while (i < text.length) {
      if (text.startsWith("\x1b]8;;", i)) {
        const end = text.indexOf("\x1b\\", i + 5);
        if (end < 0) throw new Error("Incomplete OSC");
        this.url = text.slice(i + 5, end) || undefined;
        i = end + 2;
      } else if (text.startsWith("\x1b[", i)) {
        let end = i + 2;
        while (end < text.length && text[end]! < "@") end++;
        if (end === text.length) throw new Error("Incomplete CSI");
        this.control(text.slice(i + 2, end), text[end]!);
        i = end + 1;
      } else {
        const esc = text.indexOf("\x1b", i);
        const end = esc < 0 ? text.length : esc;
        if (end === i) throw new Error("Unknown escape");
        const style = this.url ? { ...this.style, link: this.url } : this.style;
        this.x = this.buffer.write(this.x, this.y, text.slice(i, end), style);
        i = end;
      }
    }
  }

  toLines() {
    return this.buffer.toLines();
  }
}

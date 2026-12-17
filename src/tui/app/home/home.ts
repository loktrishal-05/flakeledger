import type { Rect, ScreenBuffer } from "../../term/buffer.ts";
import { glyphs, stringWidth, truncate } from "../../term/width.ts";
import type { Animator, Motion } from "../../theme/motion.ts";
import type { Palette } from "../../theme/palette.ts";
import { drawText, type Line } from "../../ui/text.ts";
import { Sky } from "./sky.ts";
import { Skyline } from "./skyline.ts";
import { renderWordmark } from "./wordmark.ts";

const NAME = "FlakeLedger";
const SEED = 0x464c;
let nextScene = 0;

type Options = {
  animator: Animator;
  motion: Motion;
  palette: Palette;
  unicode: boolean;
  info: { version: string; model: string; cwdLabel: string };
  requestRender: () => void;
};

export class HomeScene {
  private readonly id = `home:${nextScene++}`;
  private readonly options: Options;
  private readonly skyline: Skyline;
  private sky?: Sky;
  private width = 0;
  private height = 0;
  private cityRows = 0;
  private now = 0;
  private visible = false;

  constructor(options: Options) {
    this.options = options;
    this.skyline = new Skyline(0, 0, SEED, options.motion);
  }

  show(now = this.now) {
    if (this.visible) return;
    this.visible = true;
    const { animator, motion, requestRender } = this.options;
    if (motion === "off") return;
    this.tick(now);
    animator.register(this.id, motion === "full" ? 12 : 1, time => {
      this.tick(time);
      requestRender();
    });
  }

  hide() {
    this.visible = false;
    this.options.animator.unregister(this.id);
  }

  private tick(now: number) {
    this.now = now;
    this.sky?.tick(now);
    this.skyline.tick(now);
  }

  resize(w: number, h: number) {
    if (this.width === w && this.height === h) return;
    this.width = w;
    this.height = h;
    this.cityRows = w >= 40 && h >= 12 ? Math.min(8, Math.max(5, Math.trunc(h / 4))) : 0;
    this.skyline.resize(w, this.cityRows);
    this.sky = w >= 40 && h >= 8 ? new Sky(w, h - 1 - this.cityRows, SEED, this.options.motion) : undefined;
    this.sky?.tick(this.now);
  }

  setActivity(on: boolean) {
    this.skyline.setActivity(on);
  }

  celebrate(kind: "pass" | "failure", now: number) {
    this.skyline.celebrate(kind, now);
  }

  draw(buf: ScreenBuffer, rect: Rect) {
    const { palette, unicode, info } = this.options;
    this.resize(rect.width, rect.height);
    buf.fill(rect, " ");
    if (rect.height <= 0 || rect.width <= 0) return;
    if (rect.width < 40 || rect.height < 4) {
      drawText(buf, { ...rect, y: rect.y + Math.trunc(rect.height / 2), height: 1 },
        [[{ text: NAME, style: palette.style("textPrimary", { bold: true }) }]], { align: "center" });
      return;
    }

    const skyRows = rect.height - 1 - this.cityRows;
    this.sky?.draw(buf, { ...rect, height: skyRows }, palette, { unicode });
    this.skyline.draw(buf, { ...rect, y: rect.y + skyRows, height: this.cityRows }, palette, { unicode });

    const separator = unicode ? " · " : " | ";
    function label(text: string): Line {
      const safe = unicode ? text : Array.from(glyphs(text), ({ ch }) => ch.replace(/[^ -~]/gu, "?")).join("");
      return [{ text: truncate(safe, rect.width, unicode ? "…" : "..."), style: palette.style("textMuted") }];
    }
    const lines = [
      ...renderWordmark(NAME, palette, unicode),
      label("proof before patches"),
      label([info.version, info.model, info.cwdLabel].join(separator)),
    ];
    const y = Math.max(0, Math.trunc((skyRows - lines.length) * 0.7));
    const title = { ...rect, y: rect.y + y, height: Math.min(skyRows - y, lines.length) };
    // Keep one quiet block of night around the title so no star crowds the lettering.
    const width = Math.min(rect.width, Math.max(...lines.map(line => stringWidth(line[0]!.text))) + 8);
    const top = Math.max(rect.y, title.y - 1);
    buf.fill({ x: rect.x + Math.trunc((rect.width - width) / 2), y: top, width,
      height: Math.min(rect.y + skyRows, title.y + title.height + 1) - top }, " ");
    drawText(buf, title, lines, { align: "center" });
    drawText(buf, { ...rect, y: rect.y + rect.height - 1, height: 1 },
      [label(["enter send", "ctrl+p commands", "ctrl+x l sessions", "? help"].join(separator))], { align: "center" });
  }
}

import { drawText, wrapSpans } from "../../ui/text.ts";
import { inset } from "../../ui/rect.ts";
import { drawDialogFrame, Modal } from "./dialog.ts";
import type { InputEvent } from "../../term/keys.ts";
import type { Rect, ScreenBuffer } from "../../term/buffer.ts";
import type { Palette } from "../../theme/palette.ts";

type Options = {
  title: string; message: string; confirmLabel?: string; cancelLabel?: string;
  danger?: boolean; unicode?: boolean;
};

export function confirmDialog(opts: Options) {
  const { confirmLabel = "Yes", cancelLabel = "No", danger, title, unicode } = opts;
  return new class extends Modal<boolean> {
    private yes = !danger;

    protected input(event: InputEvent) {
      if (event.type !== "key") return false;
      switch (event.name) {
        case "tab": this.yes = !this.yes; break;
        case "left": this.yes = true; break;
        case "right": this.yes = false; break;
        case "y": case "n": this.done.resolve(event.name === "y"); break;
        case "enter": this.done.resolve(this.yes); break;
        default: return false;
      }
      return true;
    }

    draw(buf: ScreenBuffer, screen: Rect, palette: Palette) {
      const width = Math.min(58, screen.width);
      const lines = wrapSpans([{ text: opts.message, style: palette.style("textPrimary") }],
        Math.max(1, width - 4));
      const r = drawDialogFrame(buf, screen, { title, unicode, palette, width,
        height: lines.length + 5, footer: "tab switch   enter confirm   y/n" });
      drawText(buf, inset(r, { bottom: 1 }), lines);
      drawText(buf, inset(r, { top: Math.max(0, r.height - 1) }), [[
        { text: " " + confirmLabel + " ", style: palette.style(danger ? "failure" : "accent",
          { bold: true, inverse: this.yes }) },
        { text: " " + cancelLabel + " ", style: palette.style("textPrimary", { inverse: !this.yes }) },
      ]], { align: "center" });
    }
  }();
}

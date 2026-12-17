import type { InputEvent } from "../../term/keys.ts";
import type { Rect, ScreenBuffer } from "../../term/buffer.ts";
import type { Palette } from "../../theme/palette.ts";
import { drawText } from "../../ui/text.ts";
import { drawDialogFrame, edit, Modal, tail } from "./dialog.ts";

type Options = {
  title: string; label: string; initial?: string; unicode?: boolean;
  validate?(value: string): string | undefined;
};

export function promptDialog(opts: Options) {
  return new class extends Modal<string> {
    private value = opts.initial ?? "";
    private error?: string;

    protected input(event: InputEvent) {
      if (event.type === "key" && event.name === "enter") {
        this.error = opts.validate?.(this.value);
        if (this.error === undefined) this.done.resolve(this.value);
        return true;
      }
      const next = edit(this.value, event);
      if (next === undefined) return false;
      this.value = next;
      this.error = undefined;
      return true;
    }

    draw(buf: ScreenBuffer, screen: Rect, palette: Palette) {
      const r = drawDialogFrame(buf, screen, { title: opts.title, unicode: opts.unicode,
        palette, width: 60, height: 6, footer: "enter submit   esc cancel" });
      drawText(buf, r, [
        [{ text: opts.label, style: palette.style("textSecondary") }],
        [{ text: tail(this.value + " ", r.width), style: palette.style("textPrimary", { underline: true }) }],
        [{ text: this.error ?? "", style: palette.style("failure") }],
      ]);
    }
  }();
}

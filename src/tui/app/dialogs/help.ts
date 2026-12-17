import type { InputEvent } from "../../term/keys.ts";
import type { Rect, ScreenBuffer } from "../../term/buffer.ts";
import { DEFAULT_KEYBINDS, type Keymap } from "../../term/keymap.ts";
import type { Palette } from "../../theme/palette.ts";
import { ScrollView } from "../../ui/scroll.ts";
import { drawDialogFrame, Modal } from "./dialog.ts";

export function helpDialog(keymap: Keymap, unicode = true) {
  const groups = Map.groupBy(Object.keys(DEFAULT_KEYBINDS), action => action.split(".")[0]!);
  const rows = [...groups].flatMap(([name, actions]) => [name, ...actions]);
  return new class extends Modal<void> {
    private palette!: Palette;
    private readonly view = new ScrollView({
      follow: false, ascii: !unicode, count: () => rows.length, measure: () => 1,
      render: (index, buf, r) => {
        const action = rows[index]!;
        const heading = !action.includes(".");
        const col = Math.min(27, r.width);
        buf.write(r.x, r.y, action, this.palette.style(heading ? "accent" : "textPrimary"), col);
        if (!heading) buf.write(r.x + col, r.y, keymap.describe(action).toLowerCase() || "unbound",
          this.palette.style("textSecondary"), r.width - col);
      },
    });

    protected input(event: InputEvent) {
      if (event.type !== "key") return false;
      switch (event.name) {
        case "pageup": this.view.pageUp(); break;
        case "pagedown": this.view.pageDown(); break;
        case "up": this.view.scrollBy(-1); break;
        case "down": this.view.scrollBy(1); break;
        case "home": this.view.scrollBy(-rows.length); break;
        case "end": this.view.scrollToBottom(); break;
        default: return false;
      }
      return true;
    }

    draw(buf: ScreenBuffer, screen: Rect, palette: Palette) {
      this.palette = palette;
      this.view.draw(buf, drawDialogFrame(buf, screen, { title: "Keyboard shortcuts", unicode,
        palette, width: 72, height: rows.length + 3, footer: "up/down scroll   pgup/pgdn page   esc close" }));
    }
  }();
}

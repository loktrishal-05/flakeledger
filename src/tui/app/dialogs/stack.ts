import type { InputEvent } from "../../term/keys.ts";
import type { Dialog } from "./dialog.ts";

export class DialogStack {
  private entries: Dialog<unknown>[] = [];
  get top() { return this.entries.at(-1); }
  get isOpen() { return !!this.top; }

  push<T>(dialog: Dialog<T>) {
    this.entries.push(dialog);
    const remove = () => this.remove(dialog);
    void dialog.result.then(remove, remove);
    return dialog.result;
  }

  private remove(dialog: Dialog<unknown>) {
    this.entries = this.entries.filter(entry => entry !== dialog);
  }

  handle(event: InputEvent) {
    const top = this.top;
    if (!top) return false;
    const handled = top.handle(event);
    const escape = event.type === "key" && event.name === "escape";
    if (top.closed || escape) this.remove(top);
    return handled || escape;
  }

  draw(...args: Parameters<Dialog<unknown>["draw"]>) {
    for (const dialog of this.entries) dialog.draw(...args);
  }
}

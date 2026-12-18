import { fuzzyScore } from "../../ui/fuzzy.ts";
import type { Rect, ScreenBuffer } from "../../term/buffer.ts";
import type { InputEvent, KeyEvent } from "../../term/keys.ts";
import { stringWidth, truncate } from "../../term/width.ts";
import type { Palette } from "../../theme/palette.ts";
import { SelectList } from "../../ui/list.ts";
import { inset } from "../../ui/rect.ts";
import { drawDialogFrame, edit, Modal, tail } from "./dialog.ts";

export type SelectItem<T> = {
  label: string; detail?: string; group?: string; value: T; keybind?: string; disabled?: boolean;
};
type Options<T> = {
  title: string; items: readonly SelectItem<T>[]; placeholder: string; unicode?: boolean;
  current?: T; match?: (query: string, label: string) => readonly number[] | null | undefined;
  onPreview?: (value: T) => void;
};
type Row<T> = string | { item: SelectItem<T>; positions: readonly number[] };

function rankedItems<T>({ items, match }: Options<T>, query: string) {
  const rows = items.flatMap(item => {
    const result = query && match
      ? { positions: match(query, item.label), score: 0 }
      : fuzzyScore(query, item.label);
    if (!result?.positions || (query && !result.positions.length)) return [];
    return [{ item, group: item.group, positions: result.positions, score: result.score }];
  });
  return groupItems(rows.sort((a, b) => b.score - a.score));
}

function movement(key: KeyEvent, page: number) {
  if (key.ctrl) return new Map([["n", 1], ["p", -1]]).get(key.name);
  return new Map([["up", -1], ["down", 1], ["pageup", -page], ["pagedown", page],
    ["home", -Infinity], ["end", Infinity]]).get(key.name);
}

export function groupItems<T extends { group?: string }>(items: readonly T[]) {
  return [...Map.groupBy(items, item => item.group).values()].flat();
}

export class SelectDialog<T> extends Modal<T> {
  private readonly opts: Options<T>;
  private list = new SelectList<Row<T>>([]);
  private choices: number[] = [];
  private query = "";
  private page = 10;

  constructor(options: Options<T>) {
    super();
    this.opts = { ...options, items: groupItems(options.items) };
    this.filter();
    const current = this.choices.find(index => this.item(index)?.value === options.current);
    if (current !== undefined) this.list.selected = current;
  }

  private item(index = this.list.selected) {
    const row = this.list.items[index];
    return typeof row === "string" ? undefined : row?.item;
  }

  private filter() {
    this.list = new SelectList<Row<T>>([]);
    this.choices = [];
    let group;
    for (const { item, positions } of rankedItems(this.opts, this.query)) {
      if (item.group && item.group !== group) this.list.items.push(item.group);
      group = item.group;
      if (!item.disabled) this.choices.push(this.list.items.length);
      this.list.items.push({ item, positions });
    }
    this.list.selected = this.choices[0] ?? 0;
  }

  private move(delta: number) {
    const index = this.choices.indexOf(this.list.selected);
    const next = Math.max(0, Math.min(this.choices.length - 1, index + delta));
    this.list.selected = this.choices[next] ?? 0;
  }

  protected override cancel() {
    if (this.opts.current !== undefined) this.opts.onPreview?.(this.opts.current);
  }

  protected input(event: InputEvent) {
    const before = this.item();
    if (event.type === "key" && event.name === "enter") {
      if (before && !before.disabled) this.done.resolve(before.value);
      return true;
    }
    const delta = event.type === "key" ? movement(event, this.page) : undefined;
    if (delta !== undefined) this.move(delta);
    else {
      const query = edit(this.query, event);
      if (query === undefined) return false;
      this.query = query;
      this.filter();
    }
    const after = this.item();
    if (after && !after.disabled && after !== before) this.opts.onPreview?.(after.value);
    return true;
  }

  private render(row: Row<T>, width: number, p: Palette) {
    if (typeof row === "string") return [{ text: row, style: p.style("accent") }];
    const { item, positions } = row;
    const mark = this.opts.unicode === false ? "*" : "●";
    const current = this.opts.current !== undefined && item.value === this.opts.current;
    const key = item.keybind ?? "";
    const available = width - 2 - stringWidth(key);
    const label = truncate(item.label, Math.max(0, available - Number(!!key)), ".");
    const room = available - stringWidth(label);
    const detail = truncate(item.detail ? "  " + item.detail : "", Math.max(0, room - 1), ".");
    const muted = p.style("textMuted", { dim: true });
    return { matches: positions.map(i => i + 2), line: [
      { text: current ? mark + " " : "  ", style: p.style("accent") },
      { text: label, style: p.style("textPrimary", { bold: true, dim: item.disabled }) },
      { text: detail, style: muted },
      { text: " ".repeat(Math.max(0, room - stringWidth(detail))) + key, style: muted },
    ] };
  }

  draw(buf: ScreenBuffer, screen: Rect, palette: Palette) {
    const { title, placeholder, unicode } = this.opts;
    const body = drawDialogFrame(buf, screen, { title, unicode, palette, width: 72, height: 18,
      footer: "up/down move   enter choose   esc cancel" });
    if (!body.height) return;
    buf.write(body.x, body.y, tail(this.query, body.width) || placeholder,
      palette.style(this.query ? "textPrimary" : "textMuted"), body.width);
    const area = inset(body, { top: 1 });
    this.page = Math.max(1, area.height);
    this.list.selectedStyle = this.choices.length ? { inverse: true } : {};
    this.list.matchStyle = palette.style("accent", { underline: true });
    this.list.draw(buf, area, row => this.render(row, area.width, palette));
    if (!this.list.items.length && area.height) {
      buf.write(area.x, area.y, "No matches", palette.style("textMuted"), area.width);
    }
  }
}

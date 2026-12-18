import type { Rect, ScreenBuffer } from "../../term/buffer.ts";
import type { InputEvent, KeyEvent } from "../../term/keys.ts";
import type { Keymap } from "../../term/keymap.ts";
import type { Palette } from "../../theme/palette.ts";
import { merge } from "../../ui/style.ts";
import { drawText, type Line } from "../../ui/text.ts";
import { graphemes, splitLines, TextBuffer } from "./buffer.ts";
import { detectTrigger, type Completer, type Completion } from "./complete.ts";
import type { PromptHistory } from "./history.ts";
import { DraftStash } from "./stash.ts";

type Options = {
  keymap?: Pick<Keymap, "handle">;
  history: PromptHistory;
  completer: Completer;
  onSubmit: (text: string) => void;
  onExternalEditor?: (text: string) => string;
  stash?: DraftStash;
  unicode?: boolean;
};

const hint = "Ask anything · @ to attach files · / for commands";
const chipPattern = /\[pasted \d+ lines #\d+\]/g;
const contentWidth = (width: number) => Math.max(1, width - 2);
const maxHeight = 10;

export class PromptEditor {
  readonly buffer = new TextBuffer();
  readonly stash: DraftStash;
  private readonly options: Options;
  private rows: Completion[] = [];
  private selected = 0;
  private readonly pastes = new Map<string, string>();
  private pasteId = 0;
  private width?: number;
  private scroll = 0;

  constructor(options: Options) {
    this.options = options;
    this.stash = options.stash ?? new DraftStash();
  }

  get menu(): { rows: readonly Completion[]; selected: number } | undefined {
    return this.rows.length ? { rows: this.rows, selected: this.selected } : undefined;
  }

  handle(event: InputEvent, binding?: ReturnType<Keymap['handle']>): boolean {
    if (event.type === "paste") {
      this.paste(event.text);
      return true;
    }
    if (event.type !== "key") return false;
    // The app resolves chords once, before dispatching to the focused editor.
    const { action, pending } = binding ?? this.options.keymap?.handle(event, Date.now()) ?? {};
    if (pending) {
      this.buffer.stopTyping();
      return true;
    }
    switch (action) {
      case "input.submit": return this.submit();
      case "input.newline": return this.edit(() => this.buffer.newline());
      case "input.history.prev": return this.vertical(-1, true);
      case "input.history.next": return this.vertical(1, true);
      case "editor.open": return this.externalEditor();
    }
    return this.editKey(event);
  }

  height(width: number): number {
    return Math.min(maxHeight, this.buffer.rows(contentWidth(width)).length);
  }

  draw(buf: ScreenBuffer, rect: Rect, palette: Palette): { x: number; y: number } {
    this.width = contentWidth(rect.width);
    if (rect.height <= 0 || rect.width <= 0) return { x: rect.x, y: rect.y };
    const rows = this.buffer.rows(this.width);
    const cursorRow = this.buffer.visualIndex(rows);
    const visible = Math.min(maxHeight, rect.height);
    this.scroll = Math.max(0, Math.min(this.scroll, cursorRow, rows.length - visible), cursorRow - visible + 1);
    const body = { ...rect, x: rect.x + 2, width: Math.max(0, rect.width - 2), height: visible };
    const lines = this.buffer.isEmpty() ? [[{ text: hint, style: palette.style("textMuted", { dim: true }) }]]
      : rows.slice(this.scroll, this.scroll + visible).map(row => this.renderRow(row, palette));
    buf.fill(rect, " ");
    buf.set(rect.x, rect.y, this.options.unicode === false ? ">" : "❯", palette.style("accent"));
    drawText(buf, body, lines);
    this.drawMenu(buf, rect, palette);
    const row = rows[cursorRow]!;
    const x = body.x + row.cells[this.buffer.cursor.col - row.start]!;
    return { x: Math.min(x, rect.x + rect.width - 1), y: rect.y + cursorRow - this.scroll };
  }

  private renderRow(row: ReturnType<TextBuffer["rows"]>[number], palette: Palette): Line {
    if (!this.pastes.size) return [{ text: row.parts.join("") }];
    const source = this.buffer.line(row.line);
    const receipt = palette.style("receipt", { inverse: true });
    const ranges = [...source.matchAll(chipPattern)].filter(([token]) => this.pastes.has(token))
      .map(match => ({ start: match.index, end: match.index + match[0].length }));
    let offset = graphemes(source).slice(0, row.start).join("").length;
    return row.parts.map(text => {
      const styled = ranges.some(({ start, end }) => offset >= start && offset < end);
      offset += text.length;
      return { text, style: styled ? receipt : undefined };
    });
  }

  private drawMenu(buf: ScreenBuffer, rect: Rect, palette: Palette): void {
    const count = Math.min(this.rows.length, Math.max(0, rect.y));
    if (!count) return;
    const start = Math.min(this.selected, this.rows.length - count);
    const area = { x: rect.x, y: rect.y - count, width: rect.width, height: count };
    buf.fill(area, " ", palette.style("textPrimary"));
    const lines = this.rows.slice(start, start + count).map(({ label, detail, positions }, i) => {
      const base = palette.style("textPrimary", { inverse: start + i === this.selected });
      const matched = merge(base, palette.style("accent", { bold: true }));
      const line = graphemes(label).map((text, pos) => ({
        text, style: positions.includes(pos) ? matched : base,
      }));
      if (detail) line.push({ text: "  " + detail, style: merge(base, palette.style("textMuted")) });
      if (start + i === this.selected) {
        buf.fill({ ...area, y: area.y + i, height: 1 }, " ", base);
      }
      return line;
    });
    drawText(buf, area, lines, { ellipsis: true });
  }

  private edit(operation: () => void): true {
    operation();
    this.rows = this.options.completer.suggest(this.buffer);
    this.selected = 0;
    return true;
  }

  private closeMenu(): void {
    this.rows = [];
    this.selected = 0;
  }

  private accept(): boolean {
    const row = this.rows[this.selected];
    if (!row) return false;
    this.options.completer.accept(this.buffer, row);
    this.closeMenu();
    return true;
  }

  private paste(text: string): void {
    const lines = splitLines(text).length;
    let token = text;
    if (text.length > 1000 || lines > 15) {
      do {
        token = `[pasted ${lines} lines #${++this.pasteId}]`;
      } while (this.buffer.text().includes(token));
      this.pastes.set(token, text);
    }
    this.edit(() => this.buffer.insert(token, false));
  }

  private expanded(): string {
    return this.buffer.text().replace(chipPattern, token => this.pastes.get(token) ?? token);
  }

  private clear(): void {
    this.buffer.setText("");
    this.pastes.clear();
    this.scroll = 0;
    this.closeMenu();
  }

  private submit(): boolean {
    if (this.menu && detectTrigger(this.buffer)?.query !== this.rows[this.selected]?.label && this.accept()) return true;
    if (this.buffer.line().endsWith("\\")) {
      const line = this.buffer.cursor.line;
      const col = graphemes(this.buffer.line()).length;
      return this.edit(() => this.buffer.replace({ line, col: col - 1 }, { line, col }, "\n"));
    }
    const text = this.expanded();
    if (!text.trim()) return true;
    this.options.history.push(text);
    this.options.onSubmit(text);
    this.clear();
    return true;
  }

  private externalEditor(): boolean {
    const open = this.options.onExternalEditor;
    if (!open) return false;
    const current = this.expanded();
    const text = open(current);
    if (text === current) return true;
    const line = this.buffer.lineCount() - 1;
    return this.edit(() => this.buffer.replace({ line: 0, col: 0 },
      { line, col: graphemes(this.buffer.line(line)).length }, text));
  }

  private vertical(direction: -1 | 1, history: boolean): boolean {
    if (this.menu) {
      this.selected = (this.selected + direction + this.rows.length) % this.rows.length;
      this.buffer.stopTyping();
      return true;
    }
    const rows = this.buffer.rows(this.width ?? Infinity);
    if (history && this.buffer.visualIndex(rows) === (direction < 0 ? 0 : rows.length - 1)) {
      const text = direction < 0 ? this.options.history.prev(this.buffer.text()) : this.options.history.next();
      if (text !== undefined) {
        this.buffer.setText(text);
        return true;
      }
    }
    if (direction < 0) this.buffer.moveUp(this.width);
    else this.buffer.moveDown(this.width);
    return true;
  }

  private editKey(event: KeyEvent): boolean {
    const { name, ctrl, alt, shift, meta, text } = event;
    if (meta) return false;
    const word = ctrl || alt;
    const buffer = this.buffer;
    if (name === "tab") return this.accept();
    if (name === "escape") {
      const handled = !!this.menu || buffer.isEmpty();
      this.closeMenu();
      buffer.stopTyping();
      return handled;
    }
    if (ctrl && name === "s") {
      this.stash.push(this.expanded());
      this.options.history.reset();
      this.clear();
      return true;
    }
    if (name === "up" || name === "down") return this.vertical(name === "up" ? -1 : 1, false);
    switch (name) {
      case "left": return this.edit(() => word ? buffer.moveWordLeft() : buffer.moveLeft());
      case "right": return this.edit(() => word ? buffer.moveWordRight() : buffer.moveRight());
      case "home": return this.edit(() => ctrl ? buffer.bufferStart() : buffer.home());
      case "end": return this.edit(() => ctrl ? buffer.bufferEnd() : buffer.end());
      case "backspace": return this.edit(() => word ? buffer.deleteWordBackward() : buffer.backspace());
      case "delete": return this.edit(() => buffer.deleteForward());
    }
    if (ctrl && !alt) {
      switch (name) {
        case "a": return this.edit(() => buffer.home());
        case "e": return this.edit(() => buffer.end());
        case "w": return this.edit(() => buffer.deleteWordBackward());
        case "u": return this.edit(() => buffer.deleteToLineStart());
        case "k": return this.edit(() => buffer.deleteToLineEnd());
        case "y": return this.edit(() => buffer.redo());
        case "z": return this.edit(() => shift ? buffer.redo() : buffer.undo());
      }
    }
    return !!text && !word && this.edit(() => buffer.insert(text));
  }
}

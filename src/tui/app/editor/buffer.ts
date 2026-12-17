import { stringWidth } from "../../term/width.ts";

export type Cursor = { line: number; col: number };
type Snapshot = { lines: string[]; cursor: Cursor };
type Row = { line: number; start: number; cells: number[]; parts: string[] };
type Typing = "word" | "space";

const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
export const graphemes = (text: string) => Array.from(segmenter.segment(text), part => part.segment);
export const splitLines = (text: string) => text.replaceAll("\r\n", "\n").replaceAll("\r", "\n").split("\n");
const whitespace = (part: string) => part.trim() === "";

export class TextBuffer {
  private state: Snapshot = { lines: [""], cursor: { line: 0, col: 0 } };
  private past: Snapshot[] = [];
  private future: Snapshot[] = [];
  private typing?: Typing;
  private goal?: number;

  get cursor(): Cursor { return { ...this.state.cursor }; }
  text(): string { return this.state.lines.join("\n"); }
  isEmpty(): boolean { return this.lineCount() === 1 && this.line() === ""; }
  lineCount(): number { return this.state.lines.length; }
  line(index = this.state.cursor.line): string { return this.state.lines[index]!; }

  setText(text: string): void {
    const lines = splitLines(text);
    const line = lines.length - 1;
    this.state = { lines, cursor: { line, col: graphemes(lines[line]!).length } };
    this.past = [];
    this.future = [];
    this.stopTyping();
    this.goal = undefined;
  }

  stopTyping(): void { this.typing = undefined; }

  insert(text: string, coalesce = true): void {
    const typing = coalesce && !text.includes("\n") && !text.includes("\r") && graphemes(text).length === 1
      ? (whitespace(text) ? "space" : "word") : undefined;
    this.replace(this.cursor, this.cursor, text, typing);
  }

  newline(): void { this.insert("\n"); }
  backspace(): void { this.replace(this.step(-1), this.cursor); }
  deleteForward(): void { this.replace(this.cursor, this.step(1)); }
  deleteWordBackward(): void { this.replace(this.word(-1), this.cursor); }
  deleteToLineStart(): void { this.replace({ line: this.cursor.line, col: 0 }, this.cursor); }
  deleteToLineEnd(): void { this.replace(this.cursor, this.lineEnd(this.cursor.line)); }
  moveLeft(): void { this.move(this.step(-1)); }
  moveRight(): void { this.move(this.step(1)); }
  moveWordLeft(): void { this.move(this.word(-1)); }
  moveWordRight(): void { this.move(this.word(1)); }
  moveUp(width?: number): void { this.vertical(-1, width); }
  moveDown(width?: number): void { this.vertical(1, width); }
  home(): void { this.move({ line: this.cursor.line, col: 0 }); }
  end(): void { this.move(this.lineEnd(this.cursor.line)); }
  bufferStart(): void { this.move({ line: 0, col: 0 }); }
  bufferEnd(): void { this.move(this.lineEnd(this.lineCount() - 1)); }
  undo(): void { this.restore(this.past, this.future); }
  redo(): void { this.restore(this.future, this.past); }

  replace(from: Cursor, to: Cursor, text = "", typing?: Typing): void {
    const { lines } = this.state;
    if (!text && from.line === to.line && from.col === to.col) {
      this.stopTyping();
      return;
    }
    const before = graphemes(lines[from.line]!).slice(0, from.col).join("");
    const after = graphemes(lines[to.line]!).slice(to.col).join("");
    const inserted = splitLines(before + text);
    const last = inserted.length - 1;
    const offset = inserted[last]!.length;
    inserted[last] += after;
    // Editing at a boundary can join graphemes on either side of the insertion.
    let col = 0;
    let consumed = 0;
    for (const part of graphemes(inserted[last]!)) {
      if (consumed >= offset) break;
      consumed += part.length;
      col++;
    }
    if (!typing || !this.typing || (typing === "word" && this.typing === "space")) this.past.push(this.state);
    this.future = [];
    this.state = {
      lines: lines.slice(0, from.line).concat(inserted, lines.slice(to.line + 1)),
      cursor: { line: from.line + last, col },
    };
    this.typing = typing;
    this.goal = undefined;
  }

  rows(width: number): Row[] {
    const rows: Row[] = [];
    this.state.lines.forEach((text, line) => {
      let row: Row = { line, start: 0, cells: [0], parts: [] };
      for (const part of graphemes(text)) {
        const size = stringWidth(part);
        if (row.parts.length && row.cells.at(-1)! + size > width) {
          rows.push(row);
          row = { line, start: row.start + row.parts.length, cells: [0], parts: [] };
        }
        row.cells.push(row.cells.at(-1)! + size);
        row.parts.push(part);
      }
      rows.push(row);
    });
    return rows;
  }

  visualIndex(rows: Row[]): number {
    const { line, col } = this.state.cursor;
    return rows.findLastIndex(row => row.line === line && row.start <= col);
  }

  private restore(from: Snapshot[], to: Snapshot[]): void {
    this.stopTyping();
    this.goal = undefined;
    const state = from.pop();
    if (!state) return;
    to.push(this.state);
    this.state = state;
  }

  private move(cursor: Cursor): void {
    this.state = { ...this.state, cursor };
    this.stopTyping();
    this.goal = undefined;
  }

  private lineEnd(line: number): Cursor {
    return { line, col: graphemes(this.state.lines[line]!).length };
  }

  private step(direction: -1 | 1): Cursor {
    const { line, col } = this.state.cursor;
    const next = col + direction;
    if (next >= 0 && next <= this.lineEnd(line).col) return { line, col: next };
    if (next < 0 && line > 0) return this.lineEnd(line - 1);
    if (direction > 0 && line + 1 < this.lineCount()) return { line: line + 1, col: 0 };
    return this.cursor;
  }

  private word(direction: -1 | 1): Cursor {
    const { line, col } = this.state.cursor;
    const parts = graphemes(this.line());
    let index = direction < 0 ? col - 1 : col;
    if (parts[index] === undefined) return this.step(direction);
    if (direction < 0) {
      while (index >= 0 && whitespace(parts[index]!)) index--;
      while (index >= 0 && !whitespace(parts[index]!)) index--;
      return { line, col: index + 1 };
    }
    while (index < parts.length && !whitespace(parts[index]!)) index++;
    while (index < parts.length && whitespace(parts[index]!)) index++;
    return { line, col: index };
  }

  private vertical(direction: -1 | 1, width?: number): void {
    this.stopTyping();
    const { line, col } = this.state.cursor;
    if (width === undefined) {
      const next = line + direction;
      if (next < 0 || next >= this.lineCount()) return;
      this.goal ??= col;
      this.state = { ...this.state, cursor: { line: next, col: Math.min(this.goal, this.lineEnd(next).col) } };
      return;
    }
    const rows = this.rows(width);
    const index = this.visualIndex(rows);
    const row = rows[index]!;
    const next = rows[index + direction];
    if (!next) return;
    this.goal ??= row.cells[col - row.start]!;
    // A shared wrap boundary belongs to the start of the following row.
    const wraps = rows[index + direction + 1]?.line === next.line;
    const column = next.cells.findLastIndex((cell, i) =>
      cell <= this.goal! && (!wraps || i < next.parts.length));
    this.state = { ...this.state, cursor: { line: next.line, col: next.start + column } };
  }
}

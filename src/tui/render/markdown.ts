import { merge, type Style } from "../ui/style.ts";
import { fit, wrapSpans, type Line } from "../ui/text.ts";
import { stringWidth } from "../term/width.ts";
import { highlight, type Palette } from "./syntax.ts";

type Options = { codeBg?: string };
const marks = new Map<string, Style>([
  ["**", { bold: true }], ["*", { italic: true }], ["_", { italic: true }],
  ["~~", { strike: true }], ["`", {}],
]);

function linkAt(s: string, i: number) {
  const auto = s[i] === "<";
  const mid = auto ? i : s.indexOf("](", i + 1);
  if (mid < 0) return;
  const end = s.indexOf(auto ? ">" : ")", mid + 1);
  if (end < 0) return;
  const link = s.slice(mid + (auto ? 1 : 2), end);
  if (!link || /\p{Cc}/u.test(link) || (auto && !/^https?:\/\//.test(link))) return;
  return { link, label: auto ? link : s.slice(i + 1, mid), end: end + 1 };
}

function inline(s: string, p: Palette, style = p.style("textPrimary"), depth = 0): Line {
  if (depth >= 16) return [{ text: s, style }];
  const out: Line = [];
  let start = 0;
  function flush(i: number) {
    if (i > start) out.push({ text: s.slice(start, i), style });
  }
  let i = 0;
  while (i < s.length) {
    const url = "[<".includes(s[i]!) && linkAt(s, i);
    if (url) {
      flush(i);
      if (s[i - 1] === "!") out.push({ text: s.slice(i, url.end), style });
      else out.push(...inline(url.label, p, merge(style, { underline: true, link: url.link }), depth + 1));
      start = url.end;
      i = start;
      continue;
    }
    const mark = marks.has(s.slice(i, i + 2)) ? s.slice(i, i + 2) : s[i]!;
    const extra = marks.get(mark);
    if (!extra) { i++; continue; }
    const end = s.indexOf(mark, i + mark.length);
    if (end <= i + mark.length) { i++; continue; }
    flush(i);
    const text = s.slice(i + mark.length, end);
    if (mark === "`") out.push({ text, style: merge(style, p.style("receipt")) });
    else out.push(...inline(text, p, merge(style, extra), depth + 1));
    start = end + mark.length;
    i = start;
  }
  flush(s.length);
  return out;
}

const measure = (line: Line) => line.reduce((n, span) => n + stringWidth(span.text), 0);
function cells(s: string) {
  let row = s.trim();
  if (row.startsWith("|")) row = row.slice(1);
  if (row.endsWith("|")) row = row.slice(0, -1);
  return row.split("|").map(value => value.trim());
}

function table(rows: string[], width: number, p: Palette): Line[] {
  const align = cells(rows[1]!);
  const data = rows.filter((_, i) => i !== 1).map(row => cells(row).map(c => inline(c, p)));
  const count = Math.min(align.length, Math.ceil(width / 4));
  const sizes = Array<number>(count).fill(1);
  const wanted = sizes.map((_, i) => data.reduce((n, row) => Math.max(n, measure(row[i] ?? [])), 1));
  let spare = width - count - (count - 1) * 3;
  while (spare > 0) {
    const before = spare;
    for (let i = 0; i < count && spare; i++) {
      if (sizes[i]! < wanted[i]!) {
        sizes[i] = sizes[i]! + 1;
        spare--;
      }
    }
    if (spare === before) break;
  }
  const lines = data.map((row, r) => sizes.flatMap((size, i) => {
    const cell = r === 0 ? (row[i] ?? []).map(span => ({ ...span, style: { ...span.style, bold: true } })) : row[i] ?? [];
    const content = fit(cell, size);
    const gap = size - measure(content);
    const left = padding(align[i]!, gap);
    const divider = i ? [{ text: " │ ", style: p.style("rule") }] : [];
    return [...divider, { text: " ".repeat(left) }, ...content, { text: " ".repeat(gap - left) }];
  }));
  const rule: Line = [{ text: sizes.map(size => "─".repeat(size)).join("─┼─"), style: p.style("rule") }];
  return [lines[0]!, rule, ...lines.slice(1)];
}

function padding(marker: string, gap: number) {
  if (!marker.endsWith(":")) return 0;
  return marker.startsWith(":") ? Math.trunc(gap / 2) : gap;
}

const fence = /^(`{3,}|~{3,})/;
const heading = /^(#{1,6})(?:\s|$)/;
const list = /^(\s*)([-*+]|\d+\.)\s+/;
const rule = /^(?:-{3,}|\*{3,}|_{3,})$/;

function prefixWrap(text: string, prefix: string, width: number, p: Palette, quote = false): Line[] {
  const indent = stringWidth(prefix);
  const bar = { text: prefix, style: p.style(quote ? "textMuted" : "accent") };
  if (indent >= width) return [fit([bar], width)];
  return wrapSpans(inline(text, p), width - indent).map((line, i) =>
    [i && !quote ? { text: " ".repeat(indent) } : bar, ...line]);
}

function item(s: string, match: RegExpExecArray, width: number, p: Palette) {
  const depth = Math.trunc(match[1]!.length / 2);
  let marker = match[2]!;
  if (!marker.endsWith(".")) marker = ["•", "◦", "▪"][Math.min(depth, 2)]!;
  let text = s.slice(match[0].length);
  const task = /^\[([ xX])\](?:\s|$)/.exec(text);
  if (task) {
    marker = task[1] === " " ? "☐" : "☑";
    text = text.slice(task[0].length);
  }
  return prefixWrap(text, "  ".repeat(depth) + marker + " ", width, p);
}

function code(rows: string[], lang: string, width: number, p: Palette, options: Options) {
  const bg = options.codeBg ? { bg: options.codeBg } : {};
  const label = merge(p.style("textSecondary"), { dim: true, ...bg });
  const result = [fit([{ text: "  " + lang, style: label }], width)];
  if (rows.length) {
    for (const line of highlight(rows.join("\n"), lang, p)) {
      const content = line.map(span => ({ text: span.text, style: merge(span.style, bg) }));
      result.push(fit([{ text: "  ", style: bg }, ...content], width));
    }
  }
  return result;
}

function hard(s: string) {
  return s.endsWith("  ") || s.endsWith("\\");
}

function separate(s: string) {
  const t = s.trim();
  return !t || heading.test(t) || list.test(s) || fence.test(t) || rule.test(t) || t.startsWith(">");
}

function isTable(rows: string[], i: number) {
  const next = rows[i + 1];
  return rows[i]!.includes("|") && next?.includes("|") &&
    cells(next).every(c => /^:?-+:?$/.test(c)) && cells(rows[i]!).length === cells(next).length;
}

function block(rows: string[], i: number, width: number, p: Palette, options: Options) {
  const s = rows[i]!;
  const t = s.trim();
  let end = i + 1;
  const delimiter = fence.exec(t)?.[0];
  if (delimiter) {
    const lang = t.slice(delimiter.length).trim().split(/\s/)[0]!;
    while (end < rows.length && !closing(rows[end]!, delimiter)) end++;
    const lines = code(rows.slice(i + 1, end), lang, width, p, options);
    return { lines, end: Math.min(end + 1, rows.length), closed: end < rows.length };
  }
  if (isTable(rows, i)) {
    while (end < rows.length && rows[end]!.includes("|")) end++;
    return { lines: table(rows.slice(i, end), width, p), end };
  }
  if (separate(s)) return { lines: single(s, width, p), end, closed: !s.includes("|") };
  while (end < rows.length && !hard(rows[end - 1]!) && !separate(rows[end]!) && !isTable(rows, end)) end++;
  const text = rows.slice(i, end).map(r => r.trim()).join(" ");
  return { lines: wrapSpans(inline(text.endsWith("\\") ? text.slice(0, -1) : text, p), width), end,
    closed: hard(rows[end - 1]!) && !s.includes("|") };
}

function closing(s: string, delimiter: string) {
  const t = s.trim();
  return t.startsWith(delimiter) && fence.exec(t)?.[0] === t;
}

function single(s: string, width: number, p: Palette): Line[] {
  const t = s.trim();
  if (!t) return [[]];
  if (rule.test(t)) return [[{ text: "─".repeat(width), style: p.style("rule") }]];
  const h = heading.exec(t);
  if (h) {
    const style = merge(p.style("accent"), { bold: true, underline: h[1] === "#" });
    return wrapSpans(inline(t.slice(h[0].length), p, style), width);
  }
  const match = list.exec(s);
  if (match) return item(s, match, width, p);
  return prefixWrap(t.slice(1).trimStart(), "▎ ", width, p, true);
}

export class MarkdownStream {
  private source = "";
  private offset = 0;
  private width = 0;
  private completed: Line[] = [];
  private cached?: Line[];
  private palette: Palette;
  private options: Options;
  parserCalls = 0;

  constructor(palette: Palette, options: Options = {}) {
    this.palette = palette;
    this.options = options;
  }

  append(text: string) {
    this.source += text;
    this.cached = undefined;
    return this;
  }

  lines(width: number): Line[] {
    if (width < 1) return [];
    if (width !== this.width) {
      this.width = width;
      this.offset = 0;
      this.completed = [];
      this.cached = undefined;
    }
    if (this.cached) return this.cached;
    const raw = this.source.slice(this.offset).split("\n");
    const terminated = !raw.at(-1);
    if (terminated) raw.pop();
    const rows = raw.map(s => s.endsWith("\r") ? s.slice(0, -1) : s);
    let i = 0;
    const tail: Line[] = [];
    // A partial lookahead can still turn into a table separator or paragraph text.
    const complete = rows.length - (terminated ? 0 : 1);
    while (i < rows.length) {
      this.parserCalls++;
      const { lines, end, closed } = block(rows, i, width, this.palette, this.options);
      const stable = !tail.length && (end < complete || (closed && end <= complete));
      const target = stable ? this.completed : tail;
      for (const line of lines) target.push(line);
      if (stable) {
        while (i < end) this.offset += raw[i++]!.length + 1;
      }
      i = end;
    }
    this.cached = this.completed.concat(tail);
    return this.cached;
  }
}

export function renderMarkdown(src: string, width: number, palette: Palette, options: Options = {}) {
  return new MarkdownStream(palette, options).append(src).lines(width);
}

export function renderMarkdownStreaming(stream: MarkdownStream, width: number) {
  return stream.lines(width);
}

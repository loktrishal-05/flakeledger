import test from "node:test";
import assert from "node:assert/strict";
import { MarkdownStream, renderMarkdown, renderMarkdownStreaming } from "../src/tui/render/markdown.ts";
import { stringWidth } from "../src/tui/term/width.ts";
import type { Line } from "../src/tui/ui/text.ts";

const palette = { style: (fg: string) => ({ fg }) };
const render = (s: string, width = 80) => renderMarkdown(s, width, palette);
const text = (lines: Line[]) => lines.map(line => line.map(span => span.text).join(""));

test("partial table markers and closing fences survive arbitrary chunk boundaries", () => {
  const stream = new MarkdownStream(palette);
  let source = "";
  for (const ch of "a|b\r\n---|---\n1|2\n\n~~~js\nfoo()\n~~~\n") {
    source += ch;
    assert.deepEqual(stream.append(ch).lines(12), render(source, 12));
  }
  const before = stream.parserCalls;
  stream.append("next").lines(12);
  assert.equal(stream.parserCalls, before + 1);
});

test("headings, paragraphs, hard breaks, quotes and rules", () => {
  const lines = render("# A\n## B\n\nab\ncd  \nef\\\ngh\n> ab cd ef\n---", 7);
  assert.deepEqual(text(lines), ["A", "B", "", "ab cd", "ef", "gh", "▎ ab cd", "▎ ef", "───────"]);
  assert.deepEqual(lines[0]![0]!.style, { fg: "accent", bold: true, underline: true });
  assert.equal(lines[1]![0]!.style?.underline, false);
  assert.equal(lines[6]![0]!.style?.fg, "textMuted");
  assert.deepEqual(text(render("abc def", 4)), ["abc", "def"]);
});

test("list markers and hanging indents", () => {
  assert.deepEqual(text(render("- abc def\n  + b\n    * c\n1. d\n- [ ] e\n- [x] f", 7)),
    ["• abc", "  def", "  ◦ b", "    ▪ c", "1. d", "☐ e", "☑ f"]);
});

test("inline styles and link targets", () => {
  const line = render("**a _b_** *c* `d` ~~e~~ [f](url) <https://example.org>")[0]!;
  const style = (word: string) => line.find(span => span.text === word)!.style!;
  assert.ok(style("b").bold && style("b").italic);
  assert.ok(style("c").italic);
  assert.equal(style("d").fg, "receipt");
  assert.ok(style("e").strike);
  assert.equal(style("f").link, "url");
  assert.ok(style("f").underline);
  assert.equal(style("https://example.org").link, "https://example.org");
});

test("table alignment and narrow Unicode cells", () => {
  const src = "| abc | xyz | 123 |\n|:---|:---:|---:|\n|界界|b|c|";
  const rows = text(render(src, 20));
  assert.equal(rows[0], "abc  │ xyz │ 123");
  assert.equal(rows[1], "─────┼─────┼────");
  assert.equal(rows[2], "界界 │  b  │   c");
  for (const row of text(render(src, 11))) assert.ok(stringWidth(row) <= 11);
  for (const row of text(render(src, 7))) assert.ok(stringWidth(row) <= 7);
});

test("stream caches completed blocks and highlights unfinished fences", () => {
  const stream = new MarkdownStream(palette, { codeBg: "blue" }).append("# Head\n\n```ts\nconst x");
  const lines = renderMarkdownStreaming(stream, 8);
  assert.deepEqual(text(lines), ["Head", "", "  ts", "  const…"]);
  assert.ok(lines[2]![0]!.style?.dim);
  assert.equal(lines[3]![1]!.style?.fg, "synKeyword");
  assert.equal(lines[3]![1]!.style?.bg, "blue");
  const calls = stream.parserCalls;
  stream.append(" = 1");
  assert.equal(stream.lines(8)[0], lines[0]);
  stream.lines(8);
  assert.equal(stream.parserCalls, calls + 1);
  stream.append("\n```\nend");
  assert.deepEqual(text(stream.lines(20)), ["Head", "", "  ts", "  const x = 1", "end"]);
});

test('image destinations remain literal and have no link style', () => {
  const spans = render('![pic](https://example.test/image)').flat();
  assert.match(spans.map(span => span.text).join(''), /https:\/\/example.test\/image/);
  assert.ok(spans.every(span => !span.style?.link));
});

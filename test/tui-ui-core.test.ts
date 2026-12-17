import test from "node:test";
import assert from "node:assert/strict";
import { ScreenBuffer } from "../src/tui/term/buffer.ts";
import { splitCols, splitRows } from "../src/tui/ui/rect.ts";
import { drawBox } from "../src/tui/ui/box.ts";
import { wrap, wrapSpans, drawText } from "../src/tui/ui/text.ts";
import { spinnerFrame } from "../src/tui/ui/spinner.ts";
import { drawProgress } from "../src/tui/ui/progress.ts";
import { drawTable } from "../src/tui/ui/table.ts";
import { ToastQueue } from "../src/tui/ui/toast.ts";
import { ScrollView } from "../src/tui/ui/scroll.ts";
import { SelectList } from "../src/tui/ui/list.ts";

const rect = (width: number, height: number) => ({ x: 0, y: 0, width, height });
const line = (text: string) => [{ text }];

test("rounded boundaries and capped fractions tile the buffer", () => {
  const b = new ScreenBuffer(8, 5);
  const fr = { fr: 1 };
  splitRows(rect(8, 5), [fr, fr, fr]).forEach((row, i) => {
    splitCols(row, [1, { fr: 2, min: 1, max: 2 }, fr, fr]).forEach((c, j) => b.fill(c, "0123456789ab"[i * 4 + j]!));
  });
  assert.deepEqual(b.toLines(), ["01122233", "01122233", "45566677", "899aaabb", "899aaabb"]);
});

test("wrap graphemes, indent, hard breaks and styled words", () => {
  assert.deepEqual(wrap("  界👩‍💻 abcdef\n", 6), ["  界👩‍💻", "  abcd", "  ef", ""]);
  assert.deepEqual(wrap("ab cd", 4, { hard: true }), ["ab c", "d"]);
  const style = { fg: "#abcdef" };
  const lines = wrapSpans([{ text: "a b", style }, { text: "界", style: { bold: true } }], 3);
  const b = new ScreenBuffer(5, 2);
  drawText(b, rect(5, 2), lines, { align: "center" });
  assert.deepEqual(b.toLines(), ["  a  ", " b界 "]);
  assert.equal(b.get(1, 1)?.fg, style.fg);
  assert.equal(b.get(2, 1)?.bold, true);
});

test("box borders, clipped titles and footer", () => {
  const frames = {
    none: ["     ", "     ", "     "],
    single: ["┌ab…┐", "│   │", "└─x─┘"],
    round: ["╭ab…╮", "│   │", "╰─x─╯"],
    double: ["╔ab…╗", "║   ║", "╚═x═╝"],
    heavy: ["┏ab…┓", "┃   ┃", "┗━x━┛"],
    ascii: ["+ab…+", "|   |", "+-x-+"],
  };
  for (const border of Object.keys(frames) as (keyof typeof frames)[]) {
    const b = new ScreenBuffer(5, 3);
    const r = drawBox(b, rect(5, 3), { border, title: line("abcdef"), footer: line("x"), titleAlign: "center" });
    assert.equal(r.width, border === "none" ? 5 : 3);
    assert.deepEqual(b.toLines(), frames[border]);
  }
});

test("spinner cycles and progress tracks", () => {
  const b = new ScreenBuffer(8, 7);
  b.write(0, 0, spinnerFrame("ledger", 400) + spinnerFrame("dots", 800) + spinnerFrame("line", 10, 10));
  for (const [i, done] of [0, 37, 100].entries()) {
    assert.equal(drawProgress(b, 0, i + 1, 8, done, 100), done + "/100");
    drawProgress(b, 0, i + 4, 8, done, 100, { ascii: true });
  }
  assert.deepEqual(b.toLines(), ["  ×⠋\\   ", "        ", "███     ", "████████", "--------", "###-----", "########"]);
  drawProgress(b, 0, 3, 8, 1, 16);
  drawProgress(b, 0, 6, 8, 1, 0, { ascii: true });
  assert.equal(b.toLines()[3], "▌       ");
  assert.equal(b.toLines()[6], "--------");
});

test("table clips cells independently", () => {
  const b = new ScreenBuffer(9, 3);
  drawTable(b, rect(9, 3), { columns: [{ title: "Name", width: 4 }, { title: "N", align: "right" }],
    rows: [[line("abcdef"), line("12")]] });
  assert.deepEqual(b.toLines(), ["Name    N", "─────────", "abc…   12"]);
});

test("toast expiry and right aligned stack", () => {
  const q = new ToastQueue();
  const b = new ScreenBuffer(4, 4);
  for (const text of "abcd") q.push({ text, kind: "warn" }, 0);
  q.draw(b, rect(4, 4), 3999, { warn: { bold: true } });
  assert.deepEqual(b.toLines(), ["   b", "   c", "   d", "    "]);
  assert.equal(b.get(3, 0)?.bold, true);
  assert.deepEqual(q.active(4000), []);
});

test("selection wraps, pages, filters and highlights", () => {
  const list = new SelectList(["cat", "bat", "dog"]);
  const b = new ScreenBuffer(3, 2);
  const draw = () => list.draw(b, rect(3, 2), text => ({ line: line(text), matches: [1] }));
  list.move(-1);
  draw();
  assert.deepEqual(b.toLines(), ["bat", "dog"]);
  assert.equal(b.get(1, 1)?.underline, true);
  assert.equal(b.get(1, 1)?.inverse, true);
  list.pageUp();
  assert.equal(list.selected, 0);
  list.pageDown();
  assert.equal(list.selected, 2);
  list.filter = "AT";
  draw();
  assert.deepEqual(b.toLines(), ["cat", "bat"]);
  list.filter = "z";
  list.move(1);
  draw();
  assert.deepEqual(b.toLines(), ["   ", "   "]);
});

test("virtual scroll follows appends, releases on paging and caches both widths", () => {
  const heights = [2, 3, 2];
  const calls: number[][] = [];
  let measures = 0;
  const source = {
    count: () => heights.length,
    measure(i: number) { measures++; return heights[i]!; },
    render(i: number, b: ScreenBuffer, r: ReturnType<typeof rect>, clip: number) {
      calls.push([i, clip]);
      b.fill(r, String(i));
    },
  };
  const view = new ScrollView(source);
  const b = new ScreenBuffer(3, 3);
  const draw = () => { calls.length = 0; view.draw(b, rect(3, 3)); return b.toLines(); };
  assert.deepEqual(draw(), ["11│", "22│", "22┃"]);
  assert.deepEqual(calls, [[1, 2], [2, 0]]);
  heights.push(3);
  assert.deepEqual(draw(), ["33│", "33│", "33┃"]);
  assert.deepEqual(calls, [[3, 0]]);
  view.pageUp();
  heights.push(1);
  assert.deepEqual(draw(), ["11│", "22┃", "22│"]);
  assert.equal(measures, 10);
  view.pageDown();
  assert.equal(view.follow, false);
  view.scrollToBottom();
  view.invalidate(4);
  assert.deepEqual(draw(), ["33│", "33│", "44┃"]);
  assert.equal(measures, 12);
  view.invalidate();
  view.scrollBy(-100);
  assert.deepEqual(draw(), ["00┃", "00│", "11│"]);
  new ScrollView({ ...source, ascii: true }).draw(b, rect(3, 3));
  assert.deepEqual(b.toLines(), ["33|", "33|", "44#"]);
});

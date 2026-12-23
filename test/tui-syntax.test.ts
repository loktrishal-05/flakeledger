import test from "node:test";
import assert from "node:assert/strict";
import { highlight } from "../src/tui/render/syntax.ts";

const palette = { style: (fg: string) => ({ fg }) };
const samples = [
  ["js javascript jsx ts tsx typescript", 'const run = f("a\\"b", 12); // ok', "synKeyword:const", "synFunction:f", 'synString:"a\\"b"', "synNumber:12", "synComment:// ok"],
  ["ts rust rs go golang", "Thing", "synType:Thing"],
  ["json", '{"x":true}', 'synString:"x"', "synKeyword:true"],
  ["py python", "def f(): # note", "synKeyword:def", "synComment:# note"],
  ["go golang", "func main()", "synKeyword:func"],
  ["rs rust", "fn main()", "synKeyword:fn"],
  ["sh bash shell zsh ps1 powershell", "echo 'ok'", "synKeyword:echo", "synString:'ok'"],
  ["yml yaml", "key: false", "synKeyword:key", "synKeyword:false"],
  ["md markdown", "# title\n`x`\n~~~\nx\n~~~", "synKeyword:# title", "synString:`x`", "synString:x"],
  ["diff patch", "+a\n-b\n@@ x\n c", "diffAdded:+a", "diffRemoved:-b", "accent:@@ x", "textPrimary: c"],
  ["html xml", '<a href="x">hi</a>', "synKeyword:a", "synType:href"],
  ["css", "p {color: red;}", "synKeyword:color"],
  ["unknown", "const x", "textPrimary:const x"],
  ["TS", "/* a\nb */ const", "synComment:/* a", "synComment:b */", "synKeyword:const"],
] as const;

for (const [aliases, src, ...expected] of samples) {
  test(aliases + " " + src, () => {
    for (const lang of aliases.split(" ")) {
      const lines = highlight(src, lang, palette);
      assert.equal(lines.map(line => line.map(s => s.text).join("")).join("\n"), src);
      const tokens = lines.flat().map(s => s.style?.fg + ":" + s.text);
      for (const token of expected) assert.ok(tokens.includes(token), token);
    }
  });
}

test("5000 TypeScript lines in under 200 ms", () => {
  const code = Array(5000).fill('const x = run("hello", 42); // ok').join("\n");
  // Best of five: a busy machine can slow one run, but not make slow code fast.
  let lines: ReturnType<typeof highlight> = [], elapsed = Infinity;
  for (let i = 0; i < 5; i++) {
    const start = performance.now();
    lines = highlight(code, "ts", palette);
    elapsed = Math.min(elapsed, performance.now() - start);
  }
  assert.equal(lines.length, 5000);
  assert.ok(elapsed < 200, elapsed + " ms");
});

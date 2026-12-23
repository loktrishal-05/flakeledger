import test from "node:test";
import assert from "node:assert/strict";
import { fuzzyFilter, fuzzyScore } from "../src/tui/ui/fuzzy.ts";

test("matches in order and returns grapheme offsets", () => {
  assert.equal(fuzzyScore("gf", "config"), null);
  assert.equal(fuzzyScore("aa", "a"), null);
  assert.deepEqual(fuzzyScore("CfG", "src/config.ts")?.positions, [4, 7, 9]);
  assert.deepEqual(fuzzyScore("éB", "🌱Éab")?.positions, [1, 3]);
});

test("ranks compact matches, prefixes, shorter labels and word starts", () => {
  const cases = [
    ["cfg", "src/config.ts", "src/cli/flags.ts"],
    ["ab", "abc", "acb"], ["a", "abc", "bac"], ["a", "abc", "abcd"],
    ...Array.from("/-_. ", sep => ["b", "a" + sep + "b", "axb"]),
    ["b", "aB", "ab"],
  ] as const;
  for (const [query, first, second] of cases) {
    assert.deepEqual(fuzzyFilter(query!, [second!, first!]).map(m => m.item), [first, second]);
  }
});

test("limits after stable ranking and preserves empty query order", () => {
  const items = ["zx", "xb", "xa"];
  assert.deepEqual(fuzzyFilter("x", items, 2).map(m => m.item), items.slice(1));
  assert.deepEqual(fuzzyFilter("", items, 2), items.slice(0, 2).map(item => ({ item, score: 0, positions: [] })));
  assert.deepEqual(fuzzyFilter("q", items), []);
});

test("scores 10,000 paths in under 50 ms", t => {
  const paths = Array.from({ length: 10000 }, (_, i) => "src/pkg" + i + "/config.ts");
  // Best of five: a busy machine can slow one run, but not make slow code fast.
  let results: ReturnType<typeof fuzzyFilter> = [], elapsed = Infinity;
  for (let i = 0; i < 5; i++) {
    const start = performance.now();
    results = fuzzyFilter("cfg", paths);
    elapsed = Math.min(elapsed, performance.now() - start);
  }
  t.diagnostic(elapsed.toFixed(2) + " ms");
  assert.equal(results.length, paths.length);
  assert.ok(elapsed < 50);
});

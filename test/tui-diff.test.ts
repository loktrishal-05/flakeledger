import test from "node:test";
import assert from "node:assert/strict";
import { blend, diffStats, parseUnifiedDiff, renderDiff, renderSplit, renderUnified } from "../src/tui/render/diff.ts";
import type { Line } from "../src/tui/ui/text.ts";

const p = { diffAdded: "#00ff00", diffRemoved: "#ff0000", surface: "#000000",
  rule: "rule", accent: "accent", textMuted: "muted" };
const plain = (line: Line) => line.map(s => s.text).join("");
const patch = `--- a/code
+++ b/code
@@ -8,2 +6,2 @@
 same
-let cat();
+let dog();`;
const file = parseUnifiedDiff(patch).files[0]!;
const git = `diff --git a/new b/new
new file mode 100644
index 000..123
--- /dev/null
+++ b/new
@@ -0,0 +1 @@
+first
\\ No newline at end of file
diff --git a/gone b/gone
deleted file mode 100644
--- a/gone
+++ /dev/null
@@ -1 +0,0 @@
-last
diff --git a/x b/y
rename from x
rename to y
diff --git a/z b/z
Binary files a/z and b/z differ`;

test("git metadata and totals", () => {
  const { files } = parseUnifiedDiff(git.replaceAll("\n", "\r\n"));
  assert.deepEqual(files.map(f => f.status), ["added", "deleted", "renamed", "modified"]);
  assert.equal(files[0]!.hunks[0]!.lines[1]!.kind, "meta");
  assert.equal(files[3]!.binary, true);
  assert.deepEqual(diffStats(git), { files: 4, additions: 1, deletions: 1 });
  const output = renderDiff(git, 100, p).map(plain);
  for (const part of ["[deleted] gone", "x → y", "Binary files differ", "No newline"]) {
    assert.ok(output.some(s => s.includes(part)));
  }
});

test("plain files, multiple hunks and independent line numbers", () => {
  const { files } = parseUnifiedDiff(patch + "\n@@ -20 +30 @@\n--- body\n+++ body\n" + patch);
  assert.equal(files.length, 2);
  const hunks = files[0]!.hunks;
  assert.deepEqual(hunks[0]!.lines.map(l => [l.oldNo, l.newNo]), [[8, 6], [9, undefined], [undefined, 7]]);
  assert.deepEqual(hunks[1]!.lines[1], { kind: "add", text: "++ body", newNo: 30 });
});

test("unified snapshot and identifier tints", () => {
  const lines = renderUnified(file, 18, p);
  assert.deepEqual(lines.map(plain), ["@@ -8,2 +6,2 @@ ──", "8 6   same", "9   - let cat();", "  7 + let dog();"]);
  assert.equal(lines[0]![0]!.style?.fg, "rule");
  assert.deepEqual(lines[1]![0]!.style, { fg: "muted", dim: true });
  for (const [i, name, base, strong] of [[2, "cat", "#260000", "#590000"], [3, "dog", "#002600", "#005900"]] as const) {
    assert.deepEqual(lines[i]!.slice(2).map(s => [s.text, s.style?.bg]), [["let ", base], [name, strong], ["();", base]]);
  }
});

test("split threshold, overrides and uneven runs", () => {
  for (const width of [100, 140, 160]) {
    const lines = renderDiff(patch, width, p).map(plain);
    assert.equal(lines.length, width < 140 ? 5 : 4);
    assert.equal(lines.at(-1)!.includes("│"), width >= 140);
  }
  assert.equal(renderDiff(patch, 160, p, { layout: "unified" }).length, 5);
  const uneven = patch.replace("+6,2", "+6,3") + "\n+extra";
  const rows = renderSplit(parseUnifiedDiff(uneven).files[0]!, 160, p).map(plain);
  assert.ok(rows.every(s => s.length === 160));
  assert.match(rows[2]!, /cat.*│.*dog/);
  assert.equal(rows[3]!.trim(), "│ 8 + extra");
});

test("context folds and global cap", () => {
  const context = "--- a/f\n+++ b/f\n@@ -1,6 +1,6 @@\n" + " x\n".repeat(6);
  assert.equal(plain(renderDiff(context, 80, p).at(-1)!), "⋯ 3 unchanged lines");
  const capped = renderDiff(context + patch, 80, p, { maxLines: 7 });
  assert.equal(capped.length, 7);
  assert.equal(plain(capped[6]!), "… diff truncated");
  assert.deepEqual(renderDiff(patch, 80, p, { maxLines: 0 }), []);
});

test("syntax foreground survives truncation and punctuation changes", () => {
  const rows = renderUnified(parseUnifiedDiff(patch.replace("dog()", "dog")).files[0]!, 12, p, {
    lang: "ts", highlight: (text, lang) => [{ text, style: { fg: lang } }],
  });
  assert.equal(rows[2]!.at(-1)!.style?.fg, "ts");
  assert.ok(plain(rows[2]!).endsWith("…"));
});

test("blend weights the foreground", () => {
  assert.equal(blend("#ffffff", "#000000", 0.5), "#808080");
  assert.equal(blend("#000000", "#ffffff", 0.15), "#d9d9d9");
  assert.equal(blend("added", "surface", 0.35), "added");
});

import { fit, type Line } from "../ui/text.ts";
import { stringWidth } from "../term/width.ts";

type Entry = { kind: "context" | "add" | "del" | "meta"; text: string; oldNo?: number; newNo?: number };
type Hunk = {
  oldStart: number; oldLines: number; newStart: number; newLines: number;
  header: string; lines: Entry[];
};
export type DiffFile = {
  oldPath: string; newPath: string; status: "added" | "deleted" | "modified" | "renamed";
  hunks: Hunk[]; additions: number; deletions: number; binary: boolean;
};
type Palette = Record<"diffAdded" | "diffRemoved" | "textMuted" | "rule" | "accent" | "surface", string>;
export type DiffOptions = {
  layout?: "auto" | "unified" | "split";
  maxLines?: number;
  lang?: string;
  highlight?: (text: string, lang: string, palette: Palette) => Line;
};

function paths(oldPath: string, newPath: string) {
  const status: DiffFile["status"] = oldPath === "/dev/null" ? "added"
    : newPath === "/dev/null" ? "deleted" : oldPath === newPath ? "modified" : "renamed";
  return { oldPath, newPath, status };
}

function startFile(oldPath: string, newPath: string): DiffFile {
  return { ...paths(oldPath, newPath), hunks: [], additions: 0, deletions: 0, binary: false };
}

function metadata(file: DiffFile, row: string) {
  if (row.startsWith("new file mode ")) file.status = "added";
  if (row.startsWith("deleted file mode ")) file.status = "deleted";
  if (row.startsWith("rename from ")) file.oldPath = row.slice(12);
  if (row.startsWith("rename to ")) {
    file.newPath = row.slice(10);
    file.status = "renamed";
  }
  if (row.startsWith("Binary files ") || row === "GIT binary patch") file.binary = true;
}

function readHunk(rows: string[], index: number, file: DiffFile, match: RegExpExecArray) {
  const [, a, b = "1", c, d = "1"] = match;
  const lines: Entry[] = [];
  let oldNo = Number(a), newNo = Number(c);
  const oldEnd = oldNo + Number(b), newEnd = newNo + Number(d);
  file.hunks.push({ oldStart: oldNo, oldLines: Number(b), newStart: newNo,
    newLines: Number(d), header: rows[index]!, lines });
  while (++index < rows.length) {
    const row = rows[index]!;
    if (row.startsWith("\\ ")) {
      lines.push({ kind: "meta", text: row });
      continue;
    }
    if (oldNo >= oldEnd && newNo >= newEnd) break;
    const text = row.slice(1);
    switch (row[0]) {
      case "-": lines.push({ kind: "del", text, oldNo: oldNo++ }); file.deletions++; break;
      case "+": lines.push({ kind: "add", text, newNo: newNo++ }); file.additions++; break;
      case " ": lines.push({ kind: "context", text, oldNo: oldNo++, newNo: newNo++ }); break;
      default: return index - 1;
    }
  }
  return index - 1;
}

function pathOf(row: string, prefix: string) {
  const path = row.split("\t")[0]!.replace(/^"|"$/g, "");
  return path.startsWith(prefix) ? path.slice(2) : path;
}

export function parseUnifiedDiff(text: string) {
  const files: DiffFile[] = [];
  const rows = text.split(/\r?\n/);
  let file: DiffFile | undefined;
  let pending = false;
  let i = 0;
  while (i < rows.length) {
    const row = rows[i]!;
    if (row.startsWith("diff --git ")) {
      const pair = row.slice(11).split(/ (?="?b\/)/, 2);
      file = startFile(pathOf(pair[0]!, "a/"), pathOf(pair[1] ?? pair[0]!, "b/"));
      files.push(file);
      pending = true;
      i++;
    } else if (row.startsWith("--- ") && rows[i + 1]?.startsWith("+++ ")) {
      const old = pathOf(row.slice(4), "a/"), next = pathOf(rows[i + 1]!.slice(4), "b/");
      if (pending && file) Object.assign(file, paths(old, next));
      else {
        file = startFile(old, next);
        files.push(file);
      }
      pending = false;
      i += 2;
    } else if (file) {
      const match = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(row);
      if (match) i = readHunk(rows, i, file, match) + 1;
      else {
        metadata(file, row);
        i++;
      }
    } else {
      i++;
    }
  }
  return { files };
}

export function diffStats(text: string) {
  const { files } = parseUnifiedDiff(text);
  return files.reduce((sum, f) => ({
    files: sum.files + 1, additions: sum.additions + f.additions, deletions: sum.deletions + f.deletions,
  }), { files: 0, additions: 0, deletions: 0 });
}

export function blend(hexA: string, hexB: string, t: number) {
  if (![hexA, hexB].every(s => /^#[\da-f]{6}$/i.test(s))) return hexA;
  return "#" + [1, 3, 5].map(i => {
    const a = Number.parseInt(hexA.slice(i, i + 2), 16);
    const b = Number.parseInt(hexB.slice(i, i + 2), 16);
    return Math.round(b + (a - b) * t).toString(16).padStart(2, "0");
  }).join("");
}

function tokens(text: string) {
  return text.match(/[\p{L}\p{N}_$]+|\s+|[^\s\p{L}\p{N}_$]/gu) ?? [];
}

// Mark changed UTF-16 offsets so syntax spans can cross token boundaries.
function changes(old: string, next: string) {
  const a = tokens(old), b = tokens(next);
  const left = new Uint8Array(old.length), right = new Uint8Array(next.length);
  // Keep pathological minified lines from allocating a quadratic table.
  if ((a.length + 1) * (b.length + 1) > 1_000_000) return [left, right] as const;
  const table = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1));
  for (let i = 1; i <= a.length; i++) {
    const prev = table[i - 1]!, row = table[i]!;
    for (let j = 1; j <= b.length; j++) {
      row[j] = a[i - 1] === b[j - 1] ? prev[j - 1]! + 1 : Math.max(prev[j]!, row[j - 1]!);
    }
  }
  left.fill(1);
  right.fill(1);
  let i = a.length, j = b.length, x = old.length, y = next.length;
  while (i && j) {
    if (a[i - 1] === b[j - 1]) {
      left.fill(0, x - a[i - 1]!.length, x);
      right.fill(0, y - b[j - 1]!.length, y);
      x -= a[--i]!.length;
      y -= b[--j]!.length;
    } else if (table[i - 1]![j]! >= table[i]![j - 1]!) x -= a[--i]!.length;
    else y -= b[--j]!.length;
  }
  return [left, right] as const;
}

function tint(spans: Line, color: string, surface: string, mask?: Uint8Array) {
  const result: Line = [];
  let offset = 0;
  for (const { text, style } of spans) {
    let start = 0;
    while (start < text.length) {
      const changed = mask?.[offset + start];
      let end = start + 1;
      while (end < text.length && mask?.[offset + end] === changed) end++;
      const bg = blend(color, surface, changed ? 0.35 : 0.15);
      result.push({ text: text.slice(start, end), style: { ...style, bg } });
      start = end;
    }
    offset += text.length;
  }
  return result;
}

type View = { p: Palette; opts: DiffOptions; digits: number; split: boolean; width: number };

function cell(entry: Entry, view: View, mask?: Uint8Array): Line {
  const { p, opts, digits, split } = view;
  const number = (n?: number) => String(n ?? "").padStart(digits);
  const gutter = split ? number(entry.oldNo ?? entry.newNo)
    : number(entry.oldNo) + " " + number(entry.newNo);
  const line: Line = [{ text: gutter + " ", style: { fg: p.textMuted, dim: true } }];
  const spans = opts.highlight?.(entry.text, opts.lang ?? "", p) ?? [{ text: entry.text }];
  if (entry.kind === "context") return [...line, { text: "  " }, ...spans];
  const added = entry.kind === "add";
  const fg = added ? p.diffAdded : p.diffRemoved;
  line.push({ text: added ? "+ " : "- ", style: { fg, bg: blend(fg, p.surface, 0.15) } });
  return line.concat(tint(spans, fg, p.surface, mask));
}

function columns(left: Line, right: Line, view: View) {
  const size = Math.max(0, Math.floor((view.width - 3) / 2));
  function pad(line: Line, width: number) {
    const shown = fit(line, width);
    const used = shown.reduce((n, s) => n + stringWidth(s.text), 0);
    return shown.concat({ text: " ".repeat(Math.max(0, width - used)) });
  }
  return [...pad(left, size), { text: " │ ", style: { fg: view.p.rule } },
    ...pad(right, view.width - size - 3)];
}

function* edits(del: Entry[], add: Entry[], view: View) {
  if (!view.split) {
    const last = del.at(-1);
    const masks = last && add[0] ? changes(last.text, add[0].text) : [];
    for (const row of del) yield cell(row, view, row === last ? masks[0] : undefined);
    for (const row of add) yield cell(row, view, row === add[0] ? masks[1] : undefined);
    return;
  }
  for (let i = 0; i < Math.max(del.length, add.length); i++) {
    const a = del[i], b = add[i];
    const masks = a && b ? changes(a.text, b.text) : [];
    yield columns(a ? cell(a, view, masks[0]) : [], b ? cell(b, view, masks[1]) : [], view);
  }
}

function label(text: string, fg: string): Line {
  return [{ text, style: { fg } }];
}

function* body(lines: Entry[], view: View, collapse: boolean): Generator<Line> {
  let i = 0;
  function take(kind: Entry["kind"]) {
    const start = i;
    while (lines[i]?.kind === kind) i++;
    return lines.slice(start, i);
  }
  while (i < lines.length) {
    const row = lines[i]!;
    if (row.kind === "meta") {
      yield label(row.text, view.p.textMuted);
      i++;
    } else if (row.kind === "context") {
      const run = take("context");
      const shown = collapse ? run.slice(0, 3) : run;
      for (const item of shown) {
        const left = cell(item, view);
        yield view.split ? columns(left, cell({ ...item, oldNo: undefined }, view), view) : left;
      }
      const hidden = run.length - shown.length;
      if (hidden) yield label(`⋯ ${hidden} unchanged lines`, view.p.textMuted);
    } else yield* edits(take("del"), take("add"), view);
  }
}

function* content(file: DiffFile, view: View, headers: boolean) {
  const { p, width } = view;
  if (headers) {
    let path = file.status === "deleted" ? file.oldPath : file.newPath;
    if (file.status === "renamed") path = file.oldPath + " → " + path;
    yield [...label(`[${file.status}] ${path}`, p.accent),
      ...label("  +" + file.additions, p.diffAdded), ...label(" −" + file.deletions, p.diffRemoved)];
  }
  if (file.binary) yield label("Binary files differ", p.textMuted);
  for (const h of file.hunks) {
    const digits = String(Math.max(h.oldStart + h.oldLines - 1, h.newStart + h.newLines - 1)).length;
    yield label(h.header + " " + "─".repeat(Math.max(0, width - stringWidth(h.header) - 1)), p.rule);
    yield* body(h.lines, { ...view, digits }, headers);
  }
}

function render(files: DiffFile[], width: number, p: Palette, opts: DiffOptions, split: boolean, headers = false) {
  const result: Line[] = [];
  const limit = Math.trunc(opts.maxLines ?? Infinity);
  if (limit <= 0 || width <= 0) return result;
  for (const file of files) {
    for (const line of content(file, { width, p, opts, split, digits: 1 }, headers)) {
      if (result.length === limit) {
        result[limit - 1] = fit(label("… diff truncated", p.textMuted), width);
        return result;
      }
      result.push(fit(line, width));
    }
  }
  return result;
}

export function renderUnified(file: DiffFile, width: number, palette: Palette, opts: DiffOptions = {}) {
  return render([file], width, palette, opts, false);
}

export function renderSplit(file: DiffFile, width: number, palette: Palette, opts: DiffOptions = {}) {
  return render([file], width, palette, opts, true);
}

export function renderDiff(text: string, width: number, palette: Palette, opts: DiffOptions = {}) {
  const layout = opts.layout ?? "auto";
  const split = layout === "auto" ? width >= 140 : layout === "split";
  return render(parseUnifiedDiff(text).files, width, palette, opts, split, true);
}

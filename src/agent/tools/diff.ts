type Row = { mark: ' ' | '-' | '+'; line: string };

function lines(text: string) {
  const parts = text.replaceAll('\r\n', '\n').split('\n');
  const last = parts.pop()!;
  const result = parts.map(line => `${line}\n`);
  if (last) result.push(last);
  return result;
}

function middle(a: string[], b: string[], large: boolean): Row[] {
  const rows: Row[] = [];
  if (large || !a.length || !b.length) {
    for (const line of a) rows.push({ mark: '-', line });
    for (const line of b) rows.push({ mark: '+', line });
    return rows;
  }
  // Suffix LCS lengths; on ties show removals before insertions.
  const lengths = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) {
    const row = lengths[i]!, next = lengths[i + 1]!;
    for (let j = b.length - 1; j >= 0; j--) {
      row[j] = a[i] === b[j] ? next[j + 1]! + 1 : Math.max(next[j]!, row[j + 1]!);
    }
  }
  let i = 0, j = 0;
  while (i < a.length || j < b.length) {
    if (a[i] === b[j]) {
      rows.push({ mark: ' ', line: a[i++]! });
      j++;
    } else if (i < a.length && (j === b.length || lengths[i + 1]![j]! >= lengths[i]![j + 1]!)) {
      rows.push({ mark: '-', line: a[i++]! });
    } else rows.push({ mark: '+', line: b[j++]! });
  }
  return rows;
}

function compare(before: string, after: string) {
  const a = lines(before), b = lines(after);
  let start = 0, end = 0;
  const limit = Math.min(a.length, b.length);
  while (start < limit && a[start] === b[start]) start++;
  while (start + end < limit && a.at(-end - 1) === b.at(-end - 1)) end++;
  const common = (line: string): Row => ({ mark: ' ', line });
  const body = middle(a.slice(start, a.length - end), b.slice(start, b.length - end), Math.max(a.length, b.length) > 5000);
  return a.slice(0, start).map(common).concat(body, a.slice(a.length - end).map(common));
}

export function lineDiff(before: string, after: string) {
  const rows = compare(before, after);
  return { additions: rows.filter(r => r.mark === '+').length, deletions: rows.filter(r => r.mark === '-').length };
}

function range(offset: number, count: number) {
  return `${offset + Number(count > 0)},${count}`;
}

export function unifiedDiff(path: string, before: string, after: string, context = 3) {
  const rows = compare(before, after);
  const spans: { start: number; end: number }[] = [];
  rows.forEach(({ mark }, index) => {
    if (mark === ' ') return;
    const start = Math.max(0, index - context), end = Math.min(rows.length, index + context + 1);
    const last = spans.at(-1);
    if (last && last.end >= start) last.end = end;
    else spans.push({ start, end });
  });
  let old = 0, current = 0, cursor = 0;
  const result = [`--- a/${path}`, `+++ b/${path}`];
  for (const { start, end } of spans) {
    old += start - cursor;
    current += start - cursor;
    const group = rows.slice(start, end);
    const removed = group.filter(r => r.mark !== '+').length;
    const added = group.filter(r => r.mark !== '-').length;
    result.push(`@@ -${range(old, removed)} +${range(current, added)} @@`);
    for (const { mark, line } of group) {
      result.push(mark + (line.endsWith('\n') ? line.slice(0, -1) : `${line}\n\\ No newline at end of file`));
    }
    old += removed;
    current += added;
    cursor = end;
  }
  return spans.length ? `${result.join('\n')}\n` : '';
}

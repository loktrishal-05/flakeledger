export type FuzzyMatch = { item: string; score: number; positions: number[] };

const segmenter = new Intl.Segmenter();

// Keep highlight offsets in graphemes, with a fast path for ASCII file names.
function parts(value: string) {
  return /[^\x00-\x7f]/u.test(value)
    ? Array.from(segmenter.segment(value), part => part.segment)
    : value;
}

function wordStart(label: string | string[], index: number) {
  const before = label[index - 1]!;
  const current = label[index]!;
  return "/\\-_. ".includes(before) ||
    (before !== before.toUpperCase() && current !== current.toLowerCase());
}

function fold(value: string | string[]) {
  return typeof value === "string" ? value.toLowerCase() : value.map(ch => ch.toLowerCase());
}

function scoreItem(needle: string | string[], item: string): FuzzyMatch | null {
  const positions: number[] = [];
  if (!needle.length) return { item, score: 0, positions };
  const label = parts(item);
  const lower = fold(label);
  let score = -label.length;
  // Prefer a closer word start before the second hit (src/config for cfg).
  const first = lower.indexOf(needle[0]!);
  if (first < 0) return null;
  const second = needle.length > 1 ? lower.indexOf(needle[1]!, first + 1) : -1;
  const closer = second > first ? lower.lastIndexOf(needle[0]!, second - 1) : first;
  const start = closer > first && wordStart(label, closer) ? closer : first;
  let next = 0;
  for (const ch of needle) {
    const index = next ? lower.indexOf(ch, next) : start;
    if (index < 0) return null;
    if (index === 0) score += 14;
    else if (wordStart(label, index)) score += 10;
    if (next && index === next) score += 16;
    // Penalize gaps inside the match more than a leading directory prefix.
    score -= (index - next) * (next ? 4 : 1);
    positions.push(index);
    next = index + 1;
  }
  return { item, score, positions };
}

export function fuzzyScore(query: string, candidate: string): FuzzyMatch | null {
  return scoreItem(fold(parts(query)), candidate);
}

export function fuzzyFilter(query: string, items: readonly string[], limit = Infinity): FuzzyMatch[] {
  const needle = fold(parts(query));
  const matches: FuzzyMatch[] = [];
  for (const item of items) {
    if (!query && matches.length >= limit) break;
    const match = scoreItem(needle, item);
    if (match) matches.push(match);
  }
  if (query) matches.sort((a, b) => b.score - a.score);
  return matches.slice(0, Math.max(0, limit));
}

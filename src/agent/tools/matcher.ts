type Token = 'star' | 'recursive' | 'directories' | RegExp[];
const flags = process.platform === 'win32' ? 'iy' : 'y';

function escape(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function tokenize(pattern: string) {
  const tokens: Token[] = [];
  let i = 0;
  while (i < pattern.length) {
    const c = pattern[i]!;
    if (pattern.startsWith('**/', i)) {
      tokens.push('directories');
      i += 2;
    } else if (pattern.startsWith('**', i)) {
      tokens.push('recursive');
      i++;
    } else if (c === '*') {
      tokens.push('star');
    } else if (c === '?') {
      tokens.push([new RegExp('[^/]', flags)]);
    } else if (c === '{' && pattern.includes('}', i + 1)) {
      const end = pattern.indexOf('}', i + 1);
      tokens.push(pattern.slice(i + 1, end).split(',').map(s => new RegExp(escape(s), flags)));
      i = end;
    } else if (c === '[' && pattern.indexOf(']', i + 1) > i + 1) {
      const end = pattern.indexOf(']', i + 1);
      const chars = escape(pattern.slice(i + 1, end)).replaceAll('-', '\\-');
      tokens.push([new RegExp(`(?!/)[${chars}]`, flags)]);
      i = end;
    } else {
      tokens.push([new RegExp(escape(c), flags)]);
    }
    i++;
  }
  return tokens;
}

// Track reachable offsets instead of making adjacent wildcards backtrack in a regex.
function advance(token: Token, path: string, offsets: Set<number>) {
  const next = new Set<number>();
  if (typeof token === 'string') {
    let active = false;
    for (let i = 0; i <= path.length; i++) {
      if (offsets.has(i)) active = true;
      if (active && (token !== 'directories' || offsets.has(i) || path[i - 1] === '/')) next.add(i);
      if (token === 'star' && path[i] === '/') active = false;
    }
  } else {
    for (const start of offsets) {
      for (const fragment of token) {
        fragment.lastIndex = start;
        if (fragment.test(path)) next.add(fragment.lastIndex);
      }
    }
  }
  return next;
}

export function globToMatcher(pattern: string) {
  const tokens = tokenize(pattern);
  return {
    test(path: string) {
      let offsets = new Set([0]);
      for (const token of tokens) {
        offsets = advance(token, path, offsets);
        if (!offsets.size) return false;
      }
      return offsets.has(path.length);
    },
  };
}

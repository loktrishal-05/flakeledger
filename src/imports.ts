function literalEnd(source: string, start: number) {
  for (let i = start + 1; i < source.length; i++) {
    if (source[i] === source[start]) return i + 1;
    if (source[i] === '\\') i++;
  }
  return -1;
}

function commentEnd(source: string, start: number) {
  if (source.startsWith('/*', start)) {
    const end = source.indexOf('*/', start + 2);
    return end < 0 ? source.length : end + 2;
  }
  let end = start + 2;
  while (end < source.length && !/[\r\n\u2028\u2029]/.test(source[end]!)) end++;
  return end;
}

function maskRange(source: string, masked: string[], start: number, stop: number, comment: boolean) {
  const key = source.slice(start + 1, stop - 1);
  if (!comment && /^(?:timeout|timeoutMs|skip|todo)$/.test(key) && /^\s*:/.test(source.slice(stop))) {
    masked[start] = ' ';
    masked[stop - 1] = ' ';
    return;
  }
  for (let j = start; j < stop; j++) {
    if (source[j] !== '\n') masked[j] = ' ';
  }
  if (!comment) masked[start] = '#';
}

// Preserve offsets, line breaks and separators. A # marks a string expression.
export function code(source: string) {
  const masked = source.split('');
  for (let i = 0; i < source.length;) {
    const comment = source.startsWith('//', i) || source.startsWith('/*', i);
    if (!comment && !/['"`]/.test(source[i]!)) {
      i++;
      continue;
    }
    const end = comment ? commentEnd(source, i) : literalEnd(source, i);
    const stop = end < 0 ? source.length : end;
    maskRange(source, masked, i, stop, comment);
    i = stop;
  }
  return masked.join('');
}

// Read each identifier once; retain punctuation for call and import boundaries.
export function tokens(source: string, masked: string) {
  const result: string[] = [];
  for (let i = 0; i < masked.length;) {
    const start = i++;
    const char = masked[start]!;
    if (/\s/.test(char)) continue;
    if (char === '#' && /['"]/.test(source[start]!)) {
      i = literalEnd(source, start);
      if (i < 0) break;
    } else if (/[\w$]/.test(char)) {
      while (i < masked.length && /[\w$]/.test(masked[i]!)) i++;
    }
    result.push(source.slice(start, i));
  }
  return result;
}

// A named clause cannot span another opening brace, even on malformed input.
function namedBindings(parts: string[], start: number, bindings: string[]) {
  for (let i = start; i < parts.length; i++) {
    if (parts[i] === '}') return i + 1;
    if (parts[i] === '{' || parts[i] === ';') break;
    if (parts[i + 1] === ',' || parts[i + 1] === '}') bindings.push(parts[i]!);
  }
  return -1;
}

function fromClause(parts: string[], start: number, isImport: boolean) {
  let i = start;
  const bindings: string[] = [];
  if (isImport && /^[\w$]/.test(parts[i] ?? '')) {
    i++;
    if (parts[i] === ',') i++;
  }
  if (parts[i] === '*') {
    i++;
    if (parts[i] === 'as') i += 2;
  } else if (parts[i] === '{') {
    i = namedBindings(parts, i + 1, bindings);
  } else if (!isImport) return;
  if (parts[i] === 'from') return { index: i + 1, bindings };
}

function importClause(parts: string[], index: number) {
  if (/^['"]/.test(parts[index] ?? '')) return { index, bindings: [] };
  if (parts[index] !== '(') return fromClause(parts, index, true);
  // Only a complete literal argument, never the prefix of a computed path.
  if (parts[index + 2] === ')' || parts[index + 2] === ',') return { index: index + 1, bindings: [] };
}

export function* moduleRequests(parts: string[]) {
  for (let i = 0; i < parts.length; i++) {
    const isImport = parts[i] === 'import';
    if ((!isImport && parts[i] !== 'export') || parts[i - 1] === '.') continue;
    const clause = isImport ? importClause(parts, i + 1) : fromClause(parts, i + 1, false);
    if (!clause) continue;
    const literal = parts[clause.index];
    if (!literal || !/^['"]/.test(literal) || literal.includes('\\')) continue;
    yield { specifier: literal.slice(1, -1), bindings: isImport ? clause.bindings : [] };
  }
}

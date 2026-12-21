function lineAt(text: string, offset: number) {
  return text.slice(0, offset).replaceAll('\r\n', '\n').replaceAll('\r', '\n').split('\n').length;
}

// V8 sometimes reports an unexpected token without a position. Keep the
// diagnostic independent of the input excerpt (which may contain secrets).
function errorLine(text: string, error: unknown) {
  const message = error instanceof Error ? error.message : '';
  const position = message.split(' at position ')[1]?.split(' ')[0];
  if (position) return lineAt(text, Number(position));
  if (message.startsWith("Unexpected token '")) {
    const token = message.charAt("Unexpected token '".length);
    let i = 0;
    while (i < text.length) {
      if (text[i] === '"') i = stringEnd(text, i);
      else if (text.startsWith('true', i) || text.startsWith('null', i)) i += 3;
      else if (text.startsWith('false', i)) i += 4;
      else if (text[i] === token) return lineAt(text, i);
      i++;
    }
  }
  return lineAt(text, text.length);
}

function commentEnd(text: string, start: number, file: string) {
  if (text[start + 1] === '/') {
    let end = start + 2;
    while (end < text.length && text[end] !== '\n' && text[end] !== '\r') end++;
    return end;
  }
  const end = text.indexOf('*/', start + 2);
  if (end < 0) throw new SyntaxError(`${file}: line ${lineAt(text, start)}: unterminated comment`);
  return end + 2;
}

function stringEnd(text: string, start: number) {
  let i = start;
  while (++i < text.length && text[i] !== '"') {
    if (text[i] === '\\') i++;
  }
  return i;
}

function blankComment(chars: string[], start: number, end: number) {
  for (let i = start; i < end; i++) {
    if (chars[i] !== '\n' && chars[i] !== '\r') chars[i] = ' ';
  }
  return end - 1;
}

export function parseJsonc(text: string, file: string): unknown {
  // Blank rather than delete comments so tokens cannot fuse and offsets stay intact.
  const chars = text.split('');
  let previous = -1;
  let comma = -1;
  let i = 0;
  while (i < text.length) {
    const c = text[i]!;
    if (' \t\r\n'.includes(c)) { i++; continue; }
    if (c === '/' && (text[i + 1] === '/' || text[i + 1] === '*')) {
      i = blankComment(chars, i, commentEnd(text, i, file)) + 1;
      continue;
    }
    if (comma >= 0 && (c === ']' || c === '}')) chars[comma] = ' ';
    comma = c === ',' && previous >= 0 && !'[{,:'.includes(text[previous]!) ? i : -1;
    if (c === '"') i = stringEnd(text, i);
    previous = i;
    i++;
  }
  const json = chars.join('');
  try {
    return JSON.parse(json);
  } catch (error) {
    throw new SyntaxError(`${file}: line ${errorLine(json, error)}: invalid JSON`);
  }
}

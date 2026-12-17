const entities = new Map(Object.entries({
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', copy: '\u00a9',
  reg: '\u00ae', hellip: '\u2026', ndash: '\u2013', mdash: '\u2014',
  lsquo: '\u2018', rsquo: '\u2019', ldquo: '\u201c', rdquo: '\u201d',
}));

function decode(text: string) {
  return text.replaceAll(/&(#?\w{1,32});/g, (raw, name: string) => {
    if (!name.startsWith('#')) return entities.get(name) ?? raw;
    const code = Number(name.slice(1).replace(/^x/i, '0x'));
    return Number.isInteger(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : raw;
  });
}

function attribute(tag: string, key: string) {
  const fields = tag.matchAll(/"[^"]*"|'[^']*'|=|[^\s="'<>]+/g);
  let previous = '', wanted = false;
  for (const [field] of fields) {
    if (wanted) return decode(field.replace(/^["']|["']$/g, ''));
    wanted = field === '=' && previous.toLowerCase() === key;
    previous = field;
  }
  return '';
}

function absolute(path: string, base: string) {
  return path ? URL.parse(path, base)?.href ?? '' : '';
}

const hidden = new Set(['style', 'script', 'noscript', 'svg', 'iframe']);
const markers = new Map([['strong', '**'], ['em', '*'], ['code', '`']]);
const blocks = new Set(['p', 'div', 'section', 'article', 'blockquote', 'ul', 'ol', 'pre', 'table']);

function withoutComments(html: string) {
  const parts: string[] = [];
  let offset = 0;
  for (;;) {
    const start = html.indexOf('<!--', offset);
    if (start < 0) break;
    parts.push(html.slice(offset, start));
    const end = html.indexOf('-->', start + 4);
    if (end < 0) return parts.join('');
    offset = end + 3;
  }
  parts.push(html.slice(offset));
  return parts.join('');
}

export function convertHtml(html: string, base: string, markdown = true) {
  const lines: string[] = [];
  const lists: number[] = [];
  const links: string[] = [];
  let line = '', skip = '', pre = false, quote = false;
  function flush() {
    if (line.trim()) lines.push((quote && markdown ? '> ' : '') + line.trim());
    line = '';
  }
  function block(name: string, closing: boolean) {
    flush();
    if (name === 'blockquote') quote = !closing;
    if (name === 'ul' || name === 'ol') {
      if (closing) lists.pop();
      else lists.push(name === 'ol' ? 1 : 0);
    }
    if (name === 'pre') {
      pre = !closing;
      if (markdown) lines.push('```');
    }
  }
  function inline(name: string, tag: string, closing: boolean) {
    if (name === 'a') {
      if (closing) {
        const href = links.pop();
        if (href) line += '](' + href + ')';
      } else {
        const href = absolute(attribute(tag, 'href'), base);
        links.push(href);
        if (href) line += '[';
      }
    } else if (name === 'img') {
      const src = absolute(attribute(tag, 'src'), base);
      if (src) line += '![' + attribute(tag, 'alt') + '](' + src + ')';
    } else line += markers.get(name) ?? '';
  }
  function tagToken(tag: string, name: string, closing: boolean) {
    if (blocks.has(name)) return block(name, closing);
    if (name === 'td' || name === 'th') {
      if (closing) line = line.trimEnd() + (markdown ? ' | ' : ' ');
      return;
    }
    if (['br', 'li', 'tr'].includes(name) || /^h[1-6]$/.test(name)) {
      flush();
      if (closing || !markdown) return;
      if (name === 'tr') line = '| ';
      if (name.startsWith('h')) line = '#'.repeat(Number(name[1])) + ' ';
      if (name === 'li') {
        const n = lists.at(-1);
        line = n ? n + '. ' : '- ';
        if (n) lists[lists.length - 1] = n + 1;
      }
    } else if (markdown) inline(name, tag, closing);
  }
  for (const [token] of withoutComments(html).matchAll(/<[^<>]*>|[^<]+|</g)) {
    const match = /^<(\/?)([a-zA-Z0-9]+)/.exec(token);
    const name = match?.[2]?.toLowerCase() ?? '';
    const closing = !!match?.[1];
    if (skip) {
      if (closing && name === skip) skip = '';
    } else if (hidden.has(name) && !closing && !token.endsWith('/>')) skip = name;
    else if (!match) {
      if (token.startsWith('<!')) continue;
      const value = decode(token);
      if (pre) lines.push(value.replace(/^\n|\n$/g, ''));
      else line += value.replaceAll(/\s+/g, ' ');
    } else if (!pre || name === 'pre') tagToken(token, name, closing);
  }
  flush();
  return lines.join('\n').trim();
}

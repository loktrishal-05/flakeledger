import fs from 'node:fs';
import path from 'node:path';

export function safePath(base: string, untrusted: string): string {
  if (!untrusted.trim() || untrusted.includes('\0') || untrusted.split(/[\\/]/).includes('..')) {
    throw new RangeError('Invalid path');
  }
  base = path.resolve(base);
  const resolved = path.resolve(base, untrusted);
  const rel = path.relative(base, resolved);
  if (rel.startsWith('..') || path.isAbsolute(rel) ||
      !(resolved === base || resolved.startsWith(base + path.sep))) {
    throw new RangeError('Path outside base directory');
  }
  // Lexical containment alone would allow an existing link to redirect a write.
  let current = base;
  for (const part of rel.split(path.sep)) {
    current = path.join(current, part);
    const entry = fs.lstatSync(current, { throwIfNoEntry: false });
    if (!entry) break;
    if (entry.isSymbolicLink()) throw new RangeError('Symbolic link in path');
  }
  return resolved;
}

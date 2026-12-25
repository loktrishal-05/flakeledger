import { accessSync, constants, statSync } from 'node:fs';
import { delimiter, isAbsolute, join } from 'node:path';

const resolved = new Map<string, string>();

export function nodeScript(command: string) {
  if (!/^node\s/i.test(command)) return undefined;
  const script = command.slice(4).trimStart();
  return script && !/[\r\n\u2028\u2029]/.test(script) ? script : undefined;
}

function executable(path: string) {
  try {
    if (!statSync(path).isFile()) return false;
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

// Pin successful lookups before spawning in a different (possibly untrusted) cwd.
export function resolveExecutable(nameOrPath: string): string {
  if (isAbsolute(nameOrPath)) {
    if (executable(nameOrPath)) return nameOrPath;
    throw new Error(`Executable missing or inaccessible: ${nameOrPath}`);
  }
  if (!nameOrPath || /[\\/:\0]/.test(nameOrPath)) {
    throw new Error('Expected an executable name or absolute path');
  }
  const cached = resolved.get(nameOrPath);
  if (cached) return cached;

  const extensions = process.platform === 'win32'
    ? (process.env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';').filter(ext => /^\.\w+$/.test(ext))
    : [''];
  const suffixes = extensions.some(ext => nameOrPath.toLowerCase().endsWith(ext.toLowerCase())) ? [''] : extensions;
  for (const entry of (process.env.PATH ?? '').split(delimiter)) {
    const dir = entry.startsWith('"') && entry.endsWith('"') ? entry.slice(1, -1) : entry;
    if (!isAbsolute(dir)) continue;
    for (const suffix of suffixes) {
      const candidate = join(dir, nameOrPath + suffix);
      if (executable(candidate)) {
        resolved.set(nameOrPath, candidate);
        return candidate;
      }
    }
  }
  throw new Error(`Executable not found on PATH: ${nameOrPath}`);
}

/** Many Linux and macOS machines install only `python3`. */
export function pythonCommand(): string {
  try {
    return resolveExecutable('python');
  } catch {
    return resolveExecutable('python3');
  }
}

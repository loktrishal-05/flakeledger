import { lstat, readdir, readFile, realpath } from 'node:fs/promises';
import { resolve } from 'node:path';
import { projectDirectories } from '../agent/prompt/instructions.ts';

function parse(body: string) {
  const lines = body.replaceAll('\r\n', '\n').split('\n');
  const end = lines.indexOf('---', 1);
  const fields = new Map<string, string>();
  if (lines[0] !== '---' || end < 0) return { body, fields };
  for (const line of lines.slice(1, end)) {
    const i = line.indexOf(':');
    if (i > 0) fields.set(line.slice(0, i).trim(), line.slice(i + 1).trim());
  }
  return { body: lines.slice(end + 1).join('\n'), fields };
}

async function* files(dir: string, recursive: boolean, prefix = ''): AsyncGenerator<{ name: string; path: string }> {
  if (!(await lstat(dir).catch(() => undefined))?.isDirectory()) return;
  for (const item of await readdir(dir, { withFileTypes: true })) {
    const path = resolve(dir, item.name);
    const name = prefix + item.name;
    if (recursive && item.isDirectory()) yield* files(path, recursive, name + ':');
    else if (item.isFile() && item.name.endsWith('.md')) yield { path, name: name.slice(0, -3) };
  }
}

export async function* discoverDocuments(cwd: string, configDir: string, kind: 'agents' | 'commands') {
  const global = resolve(cwd, configDir);
  const projects = projectDirectories(await realpath(cwd)).map(dir => resolve(dir, '.flakeledger'));
  for (const [index, base] of [global, ...projects].entries()) {
    if (index && !(await lstat(base).catch(() => undefined))?.isDirectory()) continue;
    const source = index ? 'project' as const : 'global' as const;
    for await (const entry of files(resolve(base, kind), kind === 'commands')) {
      yield { ...entry, source, ...parse(await readFile(entry.path, 'utf8')) };
    }
  }
}

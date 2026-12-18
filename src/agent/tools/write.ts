import { admit } from '../admission.ts';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { lineDiff, unifiedDiff } from './diff.ts';
import { content, inputs, text } from './input.ts';
import type { FileChange, Tool, ToolContext } from './types.ts';
import { capOutput, accessible } from './util.ts';

type Input = { path: string; content: string };

export async function existing(abs: string) {
  try {
    const info = await stat(abs);
    if (!info.isFile() || info.nlink > 1) throw new Error('Expected a regular, unlinked file');
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
}

export async function readExisting(abs: string, ctx: ToolContext) {
  if (!ctx.readFiles.has(abs)) throw new Error('Read the file before overwriting it');
  return readFile(abs, 'utf8');
}

export function change(path: string, before?: string, after?: string): FileChange {
  let kind: FileChange['kind'] = 'modified';
  if (before === undefined) kind = 'added';
  if (after === undefined) kind = 'deleted';
  return { path, kind, ...lineDiff(before ?? '', after ?? '') };
}

export async function create(abs: string, data: string) {
  await mkdir(dirname(abs), { recursive: true });
  await writeFile(abs, data, { flag: 'wx' });
}

export const write: Tool<Input> = {
  name: 'write', kind: 'edit', description: 'Create a UTF-8 file or overwrite a previously read file.',
  ...inputs<Input>({ path: text, content }, ['path', 'content']),
  target: input => input.path,
  title: input => `Write ${input.path}`,
  async execute({ path, content }, ctx) {
    const abs = accessible(ctx.cwd, path);
    const before = await existing(abs) ? await readExisting(abs, ctx) : undefined;
    await admit(ctx, abs, before, content);
    ctx.signal.throwIfAborted();
    if (before === undefined) await create(abs, content);
    else await writeFile(abs, content);
    const diff = capOutput(unifiedDiff(path, before ?? '', content), { maxLines: 80 });
    return { ok: true, output: 'Wrote ' + path + '\n' + diff.text, truncated: diff.truncated, changes: [change(path, before, content)] };
  },
};

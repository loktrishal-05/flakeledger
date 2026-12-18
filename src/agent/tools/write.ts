import { digest } from './read.ts';
import { admit } from '../admission.ts';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { lineDiff, unifiedDiff } from './diff.ts';
import { content, inputs, text } from './input.ts';
import type { FileChange, Tool, ToolContext } from './types.ts';
import { capOutput, accessible, relativeLabel } from './util.ts';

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
  const path = relativeLabel(ctx.cwd, abs);
  const expected = ctx.readFiles.get(abs);
  if (!expected) throw new Error(path + ': Read the file before overwriting it');
  const data = await readFile(abs);
  if (digest(data) !== expected) throw new Error('Stale file, re-read ' + path + ' before changing it');
  return data.toString('utf8');
}

export function change(path: string, before?: string, after?: string): FileChange {
  let kind: FileChange['kind'] = 'modified';
  if (before === undefined) kind = 'added';
  if (after === undefined) kind = 'deleted';
  return { path, kind, ...lineDiff(before ?? '', after ?? '') };
}

export async function save(ctx: ToolContext, abs: string, data: string, isNew: boolean) {
  if (isNew) await mkdir(dirname(abs), { recursive: true });
  await writeFile(abs, data, { flag: isNew ? 'wx' : 'w' });
  ctx.readFiles.set(abs, digest(data));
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
    await save(ctx, abs, content, before === undefined);
    const diff = capOutput(unifiedDiff(path, before ?? '', content), { maxLines: 80 });
    return { ok: true, output: 'Wrote ' + path + '\n' + diff.text, truncated: diff.truncated, changes: [change(path, before, content)] };
  },
};

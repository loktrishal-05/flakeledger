import { mutation, type Mutation } from './mutation.ts';
import { digest } from './read.ts';
import { admit } from '../admission.ts';
import { lineDiff, unifiedDiff } from './diff.ts';
import { content, inputs, text } from './input.ts';
import type { FileChange, Tool, ToolContext } from './types.ts';
import { capOutput, accessible, relativeLabel } from './util.ts';

type Input = { path: string; content: string };

export function targetFor(ctx: ToolContext, path: string) {
  accessible(ctx.cwd, path);
  return mutation(ctx.cwd, path);
}

export class StaleEditError extends Error {}

export function readExisting(target: Mutation, ctx: ToolContext) {
  const { abs } = target;
  const path = relativeLabel(ctx.cwd, abs);
  const expected = ctx.readFiles.get(abs);
  if (!expected) throw new Error(path + ': Read the file before overwriting it');
  const data = target.read();
  if (digest(data) !== expected) throw new StaleEditError('Stale file, re-read ' + path + ' before changing it');
  return data.toString('utf8');
}

export function change(path: string, before?: string, after?: string): FileChange {
  let kind: FileChange['kind'] = 'modified';
  if (before === undefined) kind = 'added';
  if (after === undefined) kind = 'deleted';
  return { path, kind, ...lineDiff(before ?? '', after ?? '') };
}

export function save(ctx: ToolContext, target: Mutation, data?: string, before?: string) {
  target.save(data);
  ctx.recordEdit?.(relativeLabel(ctx.cwd, target.abs), before, data);
  if (data === undefined) ctx.readFiles.delete(target.abs);
  else ctx.readFiles.set(target.abs, digest(data));
}

export const write: Tool<Input> = {
  name: 'write', kind: 'edit', description: 'Create a UTF-8 file or overwrite a previously read file.',
  ...inputs<Input>({ path: text, content }, ['path', 'content']),
  target: input => input.path,
  title: input => `Write ${input.path}`,
  async execute({ path, content }, ctx) {
    const target = targetFor(ctx, path);
    const { abs } = target;
    const before = target.exists ? readExisting(target, ctx) : undefined;
    await admit(ctx, abs, before, content);
    ctx.signal.throwIfAborted();
    save(ctx, target, content, before);
    const diff = capOutput(unifiedDiff(path, before ?? '', content), { maxLines: 80 });
    return { ok: true, output: 'Wrote ' + path + '\n' + diff.text, truncated: diff.truncated, changes: [change(path, before, content)] };
  },
};

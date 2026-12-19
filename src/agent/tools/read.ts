import { rememberSensitive } from '../sensitive.ts';
import { createHash } from 'node:crypto';
import { stat } from 'node:fs/promises';
import { basename } from 'node:path';
import { inputs, positive, text } from './input.ts';
import type { Tool, ToolContext, ToolResult } from './types.ts';
import { checkedRead, isBinary, listProjectFiles, output, accessible } from './util.ts';

type Input = { path: string; offset?: number; limit?: number };

function distance(a: string, b: string) {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diagonal = row[0]!;
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const above = row[j]!;
      row[j] = Math.min(above + 1, row[j - 1]! + 1, diagonal + Number(a[i - 1] !== b[j - 1]));
      diagonal = above;
    }
  }
  return row[b.length]!;
}

async function missing(path: string, ctx: ToolContext): Promise<ToolResult> {
  const name = basename(path).toLowerCase();
  const files = await listProjectFiles(ctx.cwd, ctx.signal);
  const suggestions = files.filter(file => file !== path)
    .map(file => ({ file, rank: distance(name, basename(file).toLowerCase()) }))
    .sort((a, b) => a.rank - b.rank).slice(0, 5).map(item => item.file);
  const hint = suggestions.length ? `\nDid you mean: ${suggestions.join(', ')}?` : '';
  return { ...output(`Error: File not found: ${path}${hint}`), ok: false };
}

export function digest(data: Buffer | string) {
  return createHash('sha256').update(data).digest('hex');
}

function numbered(buffer: Buffer, { offset = 1, limit = 2000 }: Input): ToolResult {
  const lines = buffer.toString('utf8').split(/\r?\n/);
  if (lines.at(-1) === '') lines.pop();
  const end = offset - 1 + limit;
  const selected = lines.slice(offset - 1, end);
  const clipped = selected.some(line => line.length > 2000);
  const body = selected.map((line, i) => `${offset + i}\t${line.slice(0, 2000)}`).join('\n');
  return {
    ...output(body, clipped || end < lines.length),
    meta: { lines: selected.length, totalLines: lines.length },
  };
}

export const read: Tool<Input> = {
  name: 'read', kind: 'read', description: 'Read numbered lines of a text file, starting at a 1-based offset.',
  ...inputs<Input>({ path: text, offset: positive(1), limit: positive(2000) }, ['path']),
  target: input => input.path,
  title: ({ path, offset = 1, limit = 2000 }) => `Read ${path}:${offset}-${offset + limit - 1}`,
  async execute(input, ctx) {
    const abs = accessible(ctx.cwd, input.path);
    try {
      if (!(await stat(abs)).isFile()) return { ok: false, output: 'Error: Not a regular file' };
      const data = await checkedRead(ctx, abs);
      if (isBinary(data)) return { ok: false, output: 'Error: Binary file' };
      rememberSensitive(abs, data.toString('utf8'), ctx);
      const result = numbered(data, input);
      ctx.readFiles.set(abs, digest(data));
      return result;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      return missing(input.path, ctx);
    }
  },
};

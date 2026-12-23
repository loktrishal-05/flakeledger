import { isSensitivePath, rememberSensitive } from '../sensitive.ts';
import { basename } from 'node:path';
import { inputs, optionalText, positive, text } from './input.ts';
import type { Tool, ToolContext, ToolResult } from './types.ts';
import { globToMatcher, checkedRead, isBinary, output, regularFile, scopedFiles } from './util.ts';

type Input = { pattern: string; path?: string; include?: string; ignoreCase?: boolean; maxResults?: number };

async function fileLines(file: string, ctx: ToolContext) {
  const entry = await regularFile(ctx.cwd, file);
  if (!entry || isSensitivePath(file, ctx.cwd) || entry.info.size > 2 * 1024 * 1024) return [];
  const buffer = await checkedRead(ctx, entry.abs);
  if (isBinary(buffer)) return [];
  const content = buffer.toString('utf8');
  rememberSensitive(entry.abs, content, ctx);
  return content.split(/\r?\n/);
}

async function search(regex: RegExp, { include, path, maxResults = 200 }: Input, ctx: ToolContext): Promise<ToolResult> {
  const matcher = include && globToMatcher(include);
  const hits: string[] = [];
  const files = new Set<string>();
  let bytes = 0;
  let truncated = false;
  scan: for (const { file, local } of await scopedFiles(ctx, path)) {
    ctx.signal.throwIfAborted();
    if (matcher && !matcher.test(local) && !matcher.test(basename(local))) continue;
    if (ctx.readDenied?.(file)) continue;
    const lines = await fileLines(file, ctx);
    if (lines.at(-1) === '') lines.pop();
    for (const [index, line] of lines.entries()) {
      if (!regex.test(line)) continue;
      if (hits.length >= maxResults || bytes >= 50_000) {
        truncated = true;
        break scan;
      }
      const hit = `${file}:${index + 1}: ${line}`;
      hits.push(hit);
      bytes += Buffer.byteLength(hit) + 1;
      files.add(file);
    }
  }
  if (hits.length === 0) return { ok: true, output: 'No matches found', meta: { matches: 0, files: 0 } };
  return { ...output(hits.join('\n'), truncated), meta: { matches: hits.length, files: files.size } };
}

export const grep: Tool<Input> = {
  name: 'grep', kind: 'read', description: 'Search text files by regular expression with an optional include glob.',
  ...inputs<Input>({ pattern: text, path: optionalText, include: optionalText, ignoreCase: { type: 'boolean' }, maxResults: positive(200) }, ['pattern']),
  target: input => input.path ?? '.',
  title: input => `Grep ${input.pattern}`,
  async execute(input, ctx) {
    let regex: RegExp;
    try {
      regex = new RegExp(input.pattern, input.ignoreCase ? 'i' : '');
    } catch {
      return { ok: false, output: 'Error: Invalid regular expression' };
    }
    return search(regex, input, ctx);
  },
};

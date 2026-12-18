import { admit } from '../admission.ts';
import { writeFile } from 'node:fs/promises';
import { unifiedDiff } from './diff.ts';
import { content, inputs, nonemptyContent, text } from './input.ts';
import type { Tool } from './types.ts';
import { capOutput, accessible } from './util.ts';
import { change, existing, readExisting } from './write.ts';

type Input = { path: string; oldString: string; newString: string; replaceAll?: boolean };
type Match = { start: number; end: number };

function exact(source: string, needle: string) {
  const matches: Match[] = [];
  let start = source.indexOf(needle);
  while (start !== -1) {
    const end = start + needle.length;
    matches.push({ start, end });
    start = source.indexOf(needle, end);
  }
  return matches;
}

function relaxed(source: string, needle: string, eol: string) {
  const matches: Match[] = [];
  const lines = source.split(eol);
  const trailing = needle.endsWith(eol);
  const wanted = needle.split(eol).map(line => line.trimEnd());
  if (trailing) wanted.pop();
  if (!wanted.some(Boolean)) return matches;
  const offsets = [0];
  for (const line of lines) offsets.push(offsets.at(-1)! + line.length + eol.length);
  for (let i = 0; i + wanted.length <= lines.length;) {
    const end = offsets[i + wanted.length]! - (trailing ? 0 : eol.length);
    if (end <= source.length && wanted.every((line, j) => line === lines[i + j]!.trimEnd())) {
      matches.push({ start: offsets[i]!, end });
      i += wanted.length;
    } else i++;
  }
  return matches;
}

function replace(before: string, input: Input) {
  const eol = before.includes('\r\n') ? '\r\n' : '\n';
  const needle = input.oldString.replaceAll(/\r?\n/g, eol);
  const replacement = input.newString.replaceAll(/\r?\n/g, eol);
  if (!needle || needle === replacement) throw new Error('Expected nonempty oldString different from newString');
  const found = exact(before, needle);
  const matches = found.length ? found : relaxed(before, needle, eol);
  if (!matches.length) throw new Error('oldString not found');
  if (matches.length > 1 && !input.replaceAll) {
    throw new Error(`Found ${matches.length} matches; provide more context or set replaceAll`);
  }
  let cursor = 0, after = '';
  for (const { start, end } of matches) {
    after += before.slice(cursor, start) + replacement;
    cursor = end;
  }
  return { after: after + before.slice(cursor), fallback: !found.length };
}

export const edit: Tool<Input> = {
  name: 'edit', kind: 'edit', description: 'Replace a unique string in a previously read file, or replace all matches.',
  ...inputs<Input>({ path: text, oldString: nonemptyContent, newString: content, replaceAll: { type: 'boolean' } },
    ['path', 'oldString', 'newString']),
  target: input => input.path,
  title: input => `Edit ${input.path}`,
  async execute(input, ctx) {
    const abs = accessible(ctx.cwd, input.path);
    if (!await existing(abs)) throw new Error('File not found');
    const before = await readExisting(abs, ctx);
    const { after, fallback } = replace(before, input);
    const note = fallback ? 'Used trailing whitespace fallback.\n' : '';
    const diff = capOutput(note + unifiedDiff(input.path, before, after), { maxLines: 80 });
    await admit(ctx, abs, before, after);
    ctx.signal.throwIfAborted();
    await writeFile(abs, after);
    return { ok: true, output: diff.text, truncated: diff.truncated, changes: [change(input.path, before, after)] };
  },
};

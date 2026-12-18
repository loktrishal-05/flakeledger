import { admit } from '../admission.ts';
import { readFile, unlink, writeFile } from 'node:fs/promises';
import { inputs, text } from './input.ts';
import type { Tool } from './types.ts';
import { capOutput, output, accessible } from './util.ts';
import { unifiedDiff } from './diff.ts';
import { change, create, existing } from './write.ts';

type Input = { patch: string };
type Section = { action: string; path: string; body: string[] };

function parse(patch: string) {
  const lines = patch.trimEnd().split(/\r?\n/);
  if (lines.shift() !== '*** Begin Patch' || lines.pop() !== '*** End Patch') throw new Error('Invalid patch envelope');
  const sections: Section[] = [];
  for (const line of lines) {
    const header = /^\*\*\* (Add|Update|Delete) File: (.+)$/.exec(line);
    if (header) sections.push({ action: header[1]!, path: header[2]!.trim(), body: [] });
    else {
      const section = sections.at(-1);
      if (!section || line.startsWith('***')) throw new Error(`Invalid patch line: ${line}`);
      section.body.push(line);
    }
  }
  if (!sections.length) throw new Error('Empty patch');
  return sections;
}

function hunks(body: string[]) {
  const groups: { anchor: string; before: string[]; after: string[] }[] = [];
  for (const line of body) {
    if (line === '@@' || line.startsWith('@@ ')) {
      groups.push({ anchor: line.slice(3), before: [], after: [] });
      continue;
    }
    const group = groups.at(-1);
    if (!group || ![' ', '-', '+'].includes(line[0]!)) throw new Error(`Invalid hunk line: ${line}`);
    if (!line.startsWith('+')) group.before.push(line.slice(1));
    if (!line.startsWith('-')) group.after.push(line.slice(1));
  }
  if (!groups.length) throw new Error('Expected an update hunk');
  return groups;
}

function update(source: string, body: string[]) {
  const eol = source.includes('\r\n') ? '\r\n' : '\n';
  const lines = source.split(eol);
  if (!lines.at(-1)) lines.pop();
  const result: string[] = [];
  let cursor = 0;
  for (const { anchor, before, after } of hunks(body)) {
    if (!before.length && !after.length) throw new Error('Empty hunk');
    let start = cursor;
    if (anchor) {
      start = lines.indexOf(anchor, cursor) + 1;
      if (!start) throw new Error(`Context not found: ${anchor}`);
    }
    while (start <= lines.length && !before.every((line, i) => lines[start + i] === line)) start++;
    if (start > lines.length) throw new Error('Hunk did not match');
    for (; cursor < start; cursor++) result.push(lines[cursor]!);
    for (const line of after) result.push(line);
    cursor += before.length;
  }
  const combined = result.concat(lines.slice(cursor));
  const trailing = combined.length && (!source || source.endsWith('\n'));
  return combined.join(eol) + (trailing ? eol : '');
}

async function prepare(abs: string, { action, body, path }: Section) {
  const exists = await existing(abs);
  if (action === 'Add') {
    if (exists || body.some(line => !line.startsWith('+'))) throw new Error(`Cannot add ${path}`);
    return { abs, path, before: undefined, after: body.map(line => `${line.slice(1)}\n`).join('') };
  }
  if (!exists) throw new Error(`Missing file: ${path}`);
  if (action === 'Delete' && body.length) throw new Error('Unexpected delete body');
  const before = await readFile(abs, 'utf8');
  return { abs, path, before, after: action === 'Update' ? update(before, body) : undefined };
}

function targets({ patch }: Input) {
  return parse(patch).map(section => section.path);
}

export const applyPatch: Tool<Input> = {
  name: 'apply_patch', kind: 'edit', description: 'Apply a *** Begin Patch envelope with Add, Update or Delete File sections.',
  ...inputs<Input>({ patch: text }, ['patch']),
  targets,
  target: input => targets(input).join(', '),
  title: () => 'Apply patch',
  async execute({ patch }, ctx) {
    const seen = new Set<string>();
    const plans = [];
    for (const section of parse(patch)) {
      const abs = accessible(ctx.cwd, section.path);
      if (seen.has(abs)) throw new Error(`Duplicate file: ${section.path}`);
      seen.add(abs);
      plans.push(await prepare(abs, section));
    }
    for (const plan of plans) await admit(ctx, plan.abs, plan.before, plan.after);
    ctx.signal.throwIfAborted();
    const changes = plans.map(({ path, before, after }) => change(path, before, after));
    for (const { abs, before, after } of plans) {
      if (after === undefined) {
        await unlink(abs);
        ctx.readFiles.delete(abs);
      } else if (before === undefined) await create(abs, after);
      else await writeFile(abs, after);
    }
    const diff = capOutput(plans.map(({ path, before, after }) => unifiedDiff(path, before ?? '', after ?? '')).join(''), { maxLines: 80 });
    return { ...output(changes.map(file => file.kind + ' ' + file.path).join('\n') + '\n' + diff.text, diff.truncated), changes };
  },
};

import { isSensitivePath } from '../sensitive.ts';
import { inputs, optionalText, positive } from './input.ts';
import type { Tool } from './types.ts';
import { output, scopedFiles } from './util.ts';

type Input = { path?: string; depth?: number };
type Tree = Map<string, Tree | null>;

function insert(root: Tree, file: string, depth: number) {
  const parts = file.split('/');
  let parent = root;
  for (const [i, name] of parts.slice(0, depth).entries()) {
    if (i === parts.length - 1) {
      parent.set(name, null);
    } else {
      const child: Tree = parent.get(name) ?? new Map();
      parent.set(name, child);
      parent = child;
    }
  }
}

function render(tree: Tree, lines: string[], indent = ''): boolean {
  const sorted = [...tree].sort(([a, left], [b, right]) =>
    Number(!left) - Number(!right) || a.localeCompare(b));
  for (const [name, child] of sorted) {
    if (lines.length >= 1000) return true;
    lines.push(indent + name + (child ? '/' : ''));
    if (child && render(child, lines, indent + '  ')) return true;
  }
  return false;
}

export const list: Tool<Input> = {
  name: 'list', kind: 'read', description: 'List the project tree under a directory, directories first.',
  ...inputs<Input>({ path: optionalText, depth: positive(2) }),
  target: input => input.path ?? '.',
  title: input => `List ${input.path ?? '.'}`,
  async execute({ path, depth = 2 }, ctx) {
    const tree: Tree = new Map();
    for (const { local, file } of await scopedFiles(ctx, path)) {
      insert(tree, local + (isSensitivePath(file, ctx.cwd) ? ' [protected]' : ''), depth);
    }
    const lines: string[] = [];
    const truncated = render(tree, lines);
    return output(lines.join('\n'), truncated);
  },
};

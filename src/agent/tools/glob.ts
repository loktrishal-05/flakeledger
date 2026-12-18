import { isSensitivePath } from '../sensitive.ts';
import { inputs, optionalText, text } from './input.ts';
import type { Tool } from './types.ts';
import { globToMatcher, output, regularFile, scopedFiles } from './util.ts';

type Input = { pattern: string; path?: string };

export const glob: Tool<Input> = {
  name: 'glob', kind: 'read', description: 'Find files by glob relative to a directory, newest first.',
  ...inputs<Input>({ pattern: text, path: optionalText }, ['pattern']),
  target: input => input.path ?? '.',
  title: input => `Glob ${input.pattern}`,
  async execute({ pattern, path }, ctx) {
    const matcher = globToMatcher(pattern);
    const hits = [];
    for (const { file, local } of await scopedFiles(ctx, path)) {
      ctx.signal.throwIfAborted();
      if (!matcher.test(local)) continue;
      const entry = await regularFile(ctx.cwd, file);
      if (entry) hits.push({ file, time: entry.info.mtimeMs });
    }
    hits.sort((a, b) => b.time - a.time || a.file.localeCompare(b.file));
    if (hits.length === 0) return { ok: true, output: 'No files found' };
    return output(hits.slice(0, 200).map(hit => hit.file + (isSensitivePath(hit.file, ctx.cwd) ? " [protected]" : "")).join('\n'), hits.length > 200);
  },
};

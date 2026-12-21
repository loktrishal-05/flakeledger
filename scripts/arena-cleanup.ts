import { basename, join } from 'node:path';
import { cleanup } from '../src/cleanup.ts';
import { removeScratch, type scratch } from '../src/fixer.ts';
import { appendLine, scrub } from '../src/ledger.ts';

export { cleanupTemp } from '../src/cleanup.ts';

export function arenaCleanup(out: string, baseCommit: string, remove = removeScratch, wait?: (ms: number) => Promise<void>) {
  return (repoDir: string, tree: ReturnType<typeof scratch>) =>
    cleanup(tree.worktree, () => remove(repoDir, tree), wait, () => {
      const path = scrub(basename(tree.worktree));
      appendLine(join(out, 'results.jsonl'), { action: 'cleanup_warning', baseCommit, path });
    });
}

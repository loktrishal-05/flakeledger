import { rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { cleanupWorktree, type scratch } from '../src/fixer.ts';
import { scrub } from '../src/ledger.ts';

const maxRetries = 10, retryDelay = 500;

function warn(path: string, error: unknown) {
  const message = `Arena cleanup failed for ${path}: ${String(error)}`;
  const home = homedir();
  console.warn(scrub(message.replaceAll(home, '~').replaceAll(home.replaceAll('\\', '/'), '~')).replace(/[\r\n]+/g, ' '));
}

export function cleanupTemp(root: string, rm = rmSync) {
  try { rm(root, { recursive: true, force: true, maxRetries, retryDelay }); }
  catch (error) { warn(root, error); }
}

// Registered trees must be removed through Git, including branch and metadata cleanup.
export async function cleanupArenaWorktree(repoDir: string, tree: ReturnType<typeof scratch>) {
  for (let retries = 0; ; retries++) {
    try { return await cleanupWorktree(repoDir, tree); }
    catch (error) {
      if (retries === maxRetries) return warn(tree.worktree, error);
      await delay(retryDelay);
    }
  }
}

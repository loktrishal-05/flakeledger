import { realpathSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { scrub } from './ledger.ts';

// Resolve Windows 8.3 aliases before passing an existing directory to a sandbox.
export const canonicalDir = (path: string) => realpathSync.native(path);

export async function cleanup(path: string, remove: () => void | Promise<void>,
  wait: (ms: number) => Promise<void> = delay, onFailure?: () => void) {
  for (let attempt = 1; ; attempt++) {
    try { return await remove(); }
    catch (error) {
      // Git reports locked worktrees through a numeric exit status and stderr.
      const code = (error as NodeJS.ErrnoException | null)?.code;
      const transient = typeof code === 'number' || /EPERM|EBUSY|ENOTEMPTY|locked|permission denied|access is denied/i.test(`${code} ${error}`);
      if (transient && attempt < 10) {
        await wait(Math.min(1000, 200 * attempt));
        continue;
      }
      const home = homedir();
      const message = `Cleanup failed for ${path}: ${String(error)}`;
      console.warn(scrub(message.replaceAll(home, '~').replaceAll(home.replaceAll('\\', '/'), '~')).replace(/[\r\n]+/g, ' '));
      onFailure?.();
      return;
    }
  }
}

export function cleanupTemp(root: string, rm = rmSync, wait?: (ms: number) => Promise<void>) {
  return cleanup(root, () => rm(root, { recursive: true, force: true }), wait);
}

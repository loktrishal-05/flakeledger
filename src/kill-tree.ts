import { spawnSync, type ChildProcess } from 'node:child_process';
import { resolveExecutable } from './exec-path.ts';

export function killTree(child: ChildProcess, timeout: number) {
  if (!child.pid) return;
  try {
    if (process.platform !== 'win32') {
      process.kill(-child.pid, 'SIGKILL');
      return;
    }
    const result = spawnSync(resolveExecutable('taskkill'), ['/T', '/F', '/PID', String(child.pid)], {
      timeout, windowsHide: true, stdio: 'ignore',
    });
    if (result.status === 0) return;
  } catch {
    // Fall back to the direct child if group termination or taskkill lookup fails.
  }
  child.kill('SIGKILL');
}

import { safeChildEnv } from './security/env.ts';
import { spawnSync, type ChildProcess } from 'node:child_process';
import { resolveExecutable } from './exec-path.ts';

export function killTree(child: ChildProcess, timeout: number, sharedGroup = false) {
  if (!child.pid) return;
  try {
    if (process.platform !== 'win32') {
      if (sharedGroup) killDescendants(child.pid, timeout);
      else process.kill(-child.pid, 'SIGKILL');
      return;
    }
    const result = spawnSync(resolveExecutable('taskkill'), ['/T', '/F', '/PID', String(child.pid)], {
      timeout, env: safeChildEnv(), windowsHide: true, stdio: 'ignore',
    });
    if (result.status === 0) return;
  } catch {
    // Fall back to the direct child if group termination or taskkill lookup fails.
  }
  child.kill('SIGKILL');
}

function killDescendants(pid: number, timeout: number) {
  // Omega's stdio child shares the host's process group.
  const snapshot = spawnSync(resolveExecutable('ps'), ['-A', '-o', 'pid=', '-o', 'ppid='], {
    timeout, env: safeChildEnv(), encoding: 'utf8',
  });
  const children = new Map<number, number[]>();
  for (const row of (snapshot.stdout ?? '').split('\n')) {
    const [id, parent] = row.trim().split(/\s+/).map(Number);
    if (!id || !parent) continue;
    const siblings = children.get(parent) ?? [];
    siblings.push(id);
    children.set(parent, siblings);
  }
  const tree = [pid];
  for (const parent of tree) {
    for (const child of children.get(parent) ?? []) tree.push(child);
  }
  for (const id of tree) {
    try { process.kill(id, 'SIGKILL'); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error; }
  }
}

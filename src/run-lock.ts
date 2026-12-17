import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { safePath } from './safe-path.ts';

export class RunLockedError extends Error {}

function create(path: string, owner: string) {
  try {
    writeFileSync(path, owner, { flag: 'wx' });
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    return false;
  }
}

export function acquireLock(runDir: string) {
  mkdirSync(runDir, { recursive: true });
  const path = safePath(runDir, '.lock');
  const owner = JSON.stringify({ pid: process.pid, hostname: hostname(), startedAt: new Date().toISOString() });
  const release = () => unlinkSync(path);
  if (create(path, owner)) return { release, recovered: false };

  const busy = new RunLockedError('Run directory is locked; another shift may be active');
  let original: string;
  let previous;
  try {
    original = readFileSync(path, 'utf8');
    previous = JSON.parse(original);
  } catch {
    // A concurrent writer may not have finished publishing its identity yet.
    throw busy;
  }
  if (previous?.hostname !== hostname() || !Number.isSafeInteger(previous.pid) || previous.pid <= 0) throw busy;
  try {
    process.kill(previous.pid, 0);
    throw new RunLockedError(`Run directory is locked by active pid ${previous.pid} on this host`);
  } catch (error) {
    if (error instanceof RunLockedError) throw error;
    if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw busy;
  }

  // Serialize stale-owner removal and recheck identity: two contenders may
  // have observed the same dead pid before either got here.
  const guard = safePath(runDir, '.lock.recover');
  if (!create(guard, owner)) throw busy;
  try {
    if (readFileSync(path, 'utf8') !== original) throw busy;
    unlinkSync(path);
    if (!create(path, owner)) throw busy;
    return { release, recovered: true };
  } finally {
    unlinkSync(guard);
  }
}

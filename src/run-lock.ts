import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import { safePath } from './safe-path.ts';

export class RunLockedError extends Error {}

const LOCK_REFRESH_MS = 5000;
const localOwners = new Set<string>();

export function isLocalLockOwner(token: string) {
  return localOwners.has(token);
}

function create(path: string, owner: string) {
  try {
    writeFileSync(path, owner, { flag: 'wx' });
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    return false;
  }
}

function readOwner(path: string) {
  try {
    const original = readFileSync(path, 'utf8');
    return { original, owner: JSON.parse(original) };
  } catch {
    // A concurrent writer may not have finished publishing its identity yet.
    return undefined;
  }
}

function isDead(pid: number) {
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ESRCH';
  }
}

function recover(path: string, guard: string, original: string, owner: string, busy: RunLockedError) {
  // Two contenders may have observed the same stale owner.
  if (!create(guard, owner)) throw busy;
  try {
    if (readOwner(path)?.original !== original) throw busy;
    unlinkSync(path);
    if (!create(path, owner)) throw busy;
  } finally {
    unlinkSync(guard);
  }
}

function refresh(path: string, guard: string, token: string) {
  // A failed unlink may have left our own guard from the previous tick.
  if (!create(guard, token) && readFileSync(guard, 'utf8') !== token) return true;
  const temp = `${path}.${token}.tmp`;
  try {
    const current = JSON.parse(readFileSync(path, 'utf8'));
    if (current?.token !== token) return false;
    rmSync(temp, { force: true });
    writeFileSync(temp, JSON.stringify({ ...current, refreshedAt: new Date().toISOString() }), { flag: 'wx' });
    renameSync(temp, path);
    return true;
  } finally {
    unlinkSync(guard);
  }
}

function maintain(path: string, guard: string, token: string, refreshMs: number) {
  localOwners.add(token);
  const timer = setInterval(() => {
    try {
      if (!refresh(path, guard, token)) clearInterval(timer);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'ENOENT' || error instanceof SyntaxError) return;
      if (!['EPERM', 'EBUSY', 'EACCES'].includes(code ?? '')) throw error;
    }
  }, refreshMs);
  return () => {
    clearInterval(timer);
    localOwners.delete(token);
    rmSync(`${path}.${token}.tmp`, { force: true });
    try { if (readFileSync(guard, 'utf8') === token) unlinkSync(guard); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    if (readOwner(path)?.owner?.token === token) unlinkSync(path);
  };
}

export async function acquireLock(runDir: string, { resume = true, refreshMs = LOCK_REFRESH_MS, recoverExpired = true } = {}) {
  mkdirSync(runDir, { recursive: true });
  const path = safePath(runDir, '.lock');
  const guard = safePath(runDir, '.lock.recover');
  const token = randomUUID();
  const staleMs = 3 * refreshMs;
  const deadline = performance.now() + staleMs + 1000;
  const busy = new RunLockedError('Run directory is locked; another shift may be active');
  while (true) {
    const startedAt = new Date().toISOString();
    const owner = JSON.stringify({ pid: process.pid, hostname: hostname(), startedAt, token, refreshedAt: startedAt });
    if (create(path, owner)) return { release: maintain(path, guard, token, refreshMs), recovered: false };

    const previous = readOwner(path);
    const current = previous?.owner;
    if (!previous || current?.hostname !== hostname() || !Number.isSafeInteger(current.pid) || current.pid <= 0) throw busy;
    const refreshed = Date.parse(current.refreshedAt);
    if (isDead(current.pid) || (recoverExpired && Date.now() - refreshed > staleMs)) {
      recover(path, guard, previous.original, owner, busy);
      return { release: maintain(path, guard, token, refreshMs), recovered: true };
    }

    // A token held in this process proves ownership without waiting for a heartbeat.
    const remaining = deadline - performance.now();
    if (!resume || !Number.isFinite(refreshed) || localOwners.has(current.token) || remaining <= 0) {
      throw new RunLockedError(`Run directory is locked by active pid ${current.pid} on this host`);
    }
    await sleep(Math.min(250, refreshMs, remaining));
  }
}

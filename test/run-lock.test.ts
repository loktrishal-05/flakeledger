import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { acquireLock, RunLockedError } from '../src/run-lock.ts';

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'run-lock-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, '.lock');
  const read = () => JSON.parse(readFileSync(path, 'utf8'));
  const write = (owner: object) => writeFileSync(path, JSON.stringify(owner));
  const owner = { hostname: hostname(), pid: process.pid, token: randomUUID() };
  return { dir, read, write, owner };
}

test('an expired heartbeat overrides a live reused pid', async t => {
  const { dir, read, write, owner } = fixture(t);
  write({ ...owner, refreshedAt: new Date(Date.now() - 16_000).toISOString() });
  const lock = await acquireLock(dir);
  t.after(lock.release);
  assert.equal(lock.recovered, true);
  assert.notEqual(read().token, owner.token);
  assert.equal(read().refreshedAt, read().startedAt);
});

test('resume waits for a recent abandoned heartbeat to expire', async t => {
  const { dir, write, owner } = fixture(t);
  const start = Date.now();
  write({ ...owner, refreshedAt: new Date(start).toISOString() });
  const lock = await acquireLock(dir, { refreshMs: 30 });
  t.after(lock.release);
  assert.equal(lock.recovered, true);
  assert.ok(Date.now() - start > 90);
});

test('resume times out without stealing a live refreshing lock', async t => {
  const { dir, read, write, owner } = fixture(t);
  const refresh = () => write({ ...owner, refreshedAt: new Date().toISOString() });
  refresh();
  const first = read();
  const timer = setInterval(refresh, 100);
  t.after(() => clearInterval(timer));
  await assert.rejects(acquireLock(dir, { refreshMs: 200 }), RunLockedError);
  assert.equal(read().token, first.token);
  assert.notEqual(read().refreshedAt, first.refreshedAt);
});

test('a live owner that slept keeps its lock when its heartbeat returns', async t => {
  const { dir, read, write, owner } = fixture(t);
  const beat = (at: number) => write({ ...owner, refreshedAt: new Date(at).toISOString() });
  beat(Date.now() - 60_000);
  let timer: NodeJS.Timeout | undefined;
  const wake = setTimeout(() => { beat(Date.now()); timer = setInterval(() => beat(Date.now()), 50); }, 100);
  t.after(() => { clearTimeout(wake); clearInterval(timer); });
  const attempt = acquireLock(dir, { refreshMs: 200 });
  t.after(() => attempt.then(lock => lock.release(), () => {}));
  await assert.rejects(attempt, RunLockedError);
  assert.equal(read().token, owner.token);
});

test('a guard orphaned by a dead owner does not block resume, a live one does', async t => {
  const { dir, write, owner } = fixture(t);
  const guard = join(dir, '.lock.recover');
  const { pid } = spawnSync(process.execPath, ['-e', '']);
  for (const content of [owner.token, JSON.stringify({ ...owner, pid })]) {
    write({ ...owner, pid });
    writeFileSync(guard, content);
    const lock = await acquireLock(dir);
    assert.equal(lock.recovered, true);
    lock.release();
    assert.deepEqual(readdirSync(dir), []);
  }
  write({ ...owner, pid });
  writeFileSync(guard, JSON.stringify({ ...owner, token: randomUUID() }));
  await assert.rejects(acquireLock(dir), RunLockedError);
});

test('a recovery killed before it recreated the lock does not mute the next heartbeat', async t => {
  const { dir, read, owner } = fixture(t);
  const { pid } = spawnSync(process.execPath, ['-e', '']);
  writeFileSync(join(dir, '.lock.recover'), JSON.stringify({ ...owner, pid }));
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: Date.now() });
  const lock = await acquireLock(dir);
  const first = read();
  t.mock.timers.tick(5000);
  assert.notEqual(read().refreshedAt, first.refreshedAt);
  lock.release();
  assert.deepEqual(readdirSync(dir), []);
});

test('orphan cleanup gives back a guard that another contender just installed', async t => {
  const { dir, write, owner } = fixture(t);
  const { pid } = spawnSync(process.execPath, ['-e', '']);
  const guard = join(dir, '.lock.recover');
  write({ ...owner, pid });
  writeFileSync(guard, owner.token);
  const live = JSON.stringify({ ...owner, token: randomUUID() });
  const { renameSync } = fs;
  const rename = t.mock.method(fs, 'renameSync', (from: string, to: string) => {
    writeFileSync(from, live); // The other contender wins between our read and our rename.
    renameSync(from, to);
  });
  syncBuiltinESMExports();
  try { await assert.rejects(acquireLock(dir), RunLockedError); }
  finally { rename.mock.restore(); syncBuiltinESMExports(); }
  assert.equal(readFileSync(guard, 'utf8'), live);
});

test('the owner keeps refreshing until release', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: Date.now() });
  const { dir, read } = fixture(t);
  const lock = await acquireLock(dir);
  const first = read();
  for (let i = 0; i < 4; i++) {
    t.mock.timers.tick(5000);
    assert.deepEqual(read(), { ...first, refreshedAt: new Date().toISOString() });
  }
  lock.release();
  t.mock.timers.tick(5000);
  assert.deepEqual(readdirSync(dir), []);
});

test('sharing violations retry on the next heartbeat without stale temp or guard files', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: Date.now() });
  const { dir, read } = fixture(t);
  const lock = await acquireLock(dir);
  for (const code of ['EPERM', 'EBUSY', 'EACCES']) {
    const before = read();
    const rename = t.mock.method(fs, 'renameSync', () => { throw Object.assign(new Error(code), { code }); });
    syncBuiltinESMExports();
    try { t.mock.timers.tick(5000); }
    finally { rename.mock.restore(); syncBuiltinESMExports(); }
    assert.deepEqual(read(), before);
    t.mock.timers.tick(5000);
    assert.equal(read().refreshedAt, new Date().toISOString());
    assert.deepEqual(readdirSync(dir), ['.lock']);
  }
  lock.release();
});

test('refresh and release leave a replacement token untouched', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: Date.now() });
  const { dir, read, write, owner } = fixture(t);
  const lock = await acquireLock(dir, { refreshMs: 50 });
  const first = read();
  t.mock.timers.tick(50);
  assert.deepEqual(read(), { ...first, refreshedAt: new Date().toISOString() });
  const replacement = { ...first, token: owner.token };
  write(replacement);
  t.mock.timers.tick(50);
  assert.deepEqual(read(), replacement);
  lock.release();
  assert.deepEqual(read(), replacement);
  assert.deepEqual(readdirSync(dir), ['.lock']);
});

test('legacy live locks and foreign or incomplete identities fail closed', async t => {
  const { dir, write, owner } = fixture(t);
  for (const record of [{ pid: process.pid, hostname: hostname() }, {},
    { ...owner, hostname: 'other-' + hostname(), refreshedAt: new Date(0).toISOString() }]) {
    write(record);
    await assert.rejects(acquireLock(dir), RunLockedError);
  }
});

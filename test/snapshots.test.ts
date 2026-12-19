import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { linkSync, existsSync, mkdirSync, mkdtempSync, realpathSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test, type TestContext } from 'node:test';
import { resolveExecutable } from '../src/exec-path.ts';
import { SnapshotStore, Timeline } from '../src/session/snapshots.ts';

function unavailable() {
  try {
    resolveExecutable('git');
    return false;
  } catch {
    return 'Git unavailable on PATH';
  }
}

function project(t: TestContext) {
  const cwd = mkdtempSync(join(tmpdir(), 'flake snapshots '));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const options = { cwd, dataDir: join(cwd, 'private data'), sessionId: 'test' };
  const path = (name: string) => join(cwd, name);
  const put = (name: string, value: string | Buffer) => writeFileSync(path(name), value);
  const read = (name: string) => readFileSync(path(name), 'utf8');
  const store = new SnapshotStore(options);
  const timeline = () => new Timeline(new SnapshotStore(options));
  return { cwd, store, timeline, path, put, read };
}

describe('shadow snapshots', { skip: unavailable() }, () => {
  test('rejects unsafe inputs before initializing storage', async t => {
    const { cwd, path, store } = project(t);
    const options = { cwd, sessionId: 'valid', dataDir: path('data') };
    assert.throws(() => new SnapshotStore({ ...options, sessionId: '../session' }), /session ID/);
    assert.throws(() => new SnapshotStore({ ...options, dataDir: path('.git') }), /directory/);
    await assert.rejects(store.restore('--help'), /reference/);
    for (const unsafe of ['../outside', '.git/index', cwd]) {
      await assert.rejects(store.restore('a'.repeat(40), { paths: [unsafe] }), /restore path/);
    }
    assert.equal(existsSync(path('private data')), false);
  });

  test('working and committed diffs, binary counts and stable refs', async t => {
    const { store, put } = project(t);
    put('a b', 'old\n');
    const first = await store.capture('initial');
    assert.deepEqual(await store.capture('same'), first);
    put('a b', 'new\n');
    put('binary', Buffer.from([0, 1]));
    const diff = await store.diff(first.ref);
    assert.match(diff, /-old\n\+new/);
    assert.match(diff, /Binary files/);
    const last = await store.capture('last');
    assert.equal(await store.diff(first.ref, last.ref), diff);
    assert.deepEqual(await store.changedFiles(first.ref, last.ref), [
      { path: 'a b', kind: 'M', additions: 1, deletions: 1 },
      { path: 'binary', kind: 'A', additions: 0, deletions: 0 },
    ]);
  });

  test('partial, full and inverse restore preserve bytes and user Git metadata', async t => {
    const { cwd, store, put, path, read } = project(t);
    const git = (...args: string[]) => execFileSync(resolveExecutable('git'), args, { cwd, timeout: 20000, windowsHide: true });
    git('init', '-q');
    put('edit', 'original\r\n');
    put('lost', 'gone');
    git('add', 'edit');
    const metadata = () => ['HEAD', 'index'].map(name => {
      const file = path('.git/' + name);
      return [statSync(file).mtimeMs, createHash('sha256').update(readFileSync(file)).digest('hex')];
    });
    const original = metadata();
    const { ref } = await store.capture('initial');
    put('edit', 'modified');
    put('extra', 'added');
    rmSync(path('lost'));
    await store.restore(ref, { paths: ['lost'] });
    assert.equal(read('lost'), 'gone');
    assert.equal(read('edit'), 'modified');
    rmSync(path('lost'));
    const { before } = await store.restore(ref);
    assert.equal(read('edit'), 'original\r\n');
    assert.equal(read('lost'), 'gone');
    assert.ok(!existsSync(path('extra')));
    await store.restore(before);
    assert.equal(read('extra'), 'added');
    assert.ok(!existsSync(path('lost')));
    assert.deepEqual(metadata(), original);
  });

  test('exclusions and oversized files survive restore', async t => {
    const { store, put, path } = project(t);
    put('.gitignore', 'ignored\n');
    const { ref } = await store.capture('base');
    mkdirSync(path('node_modules'));
    for (const file of ['node_modules/x', 'ignored']) put(file, 'ignored');
    put('large', Buffer.alloc(5 * 1024 * 1024 + 1));
    assert.deepEqual(await store.capture('excluded'), { ref, files: 1 });
    assert.deepEqual(store.skipped, ['large']);
    await store.restore(ref);
    assert.ok(existsSync(path('large')));
  });

  test('turns persist through restart in both directions', async t => {
    const { timeline, put, read } = project(t);
    put('file', '0');
    for (const turn of [1, 2]) {
      await timeline().beforeTurn(turn);
      put('file', String(turn));
      assert.equal((await timeline().afterTurn(turn)).files.length, 1);
    }
    for (const [method, turn, value] of [
      ['undo', 2, '1'], ['undo', 1, '0'], ['redo', 1, '1'], ['redo', 2, '2'],
    ] as const) {
      const result = await timeline()[method]();
      assert.equal(result.turn, turn);
      assert.equal(result.files[0]?.path, 'file');
      assert.equal(read('file'), value);
    }
  });
});


test('snapshots exclude protected material before staging and during restore', { skip: unavailable() }, async t => {
  const { store, put, read, cwd, path } = project(t);
  put('.env.local', 'snapshot-canary');
  const first = await store.capture('first');
  assert.equal(first.files, 0);
  assert.deepEqual(store.skipped, ['.env.local']);
  const hash = createHash('sha256').update(realpathSync(cwd)).digest('hex').slice(0, 16);
  const objects = execFileSync(resolveExecutable('git'), ['--git-dir=' + path('private data/snapshots/' + hash),
    'cat-file', '--batch-all-objects', '--batch-check=%(objecttype)'], { cwd, windowsHide: true });
  assert.doesNotMatch(objects.toString(), /blob/);
  put('.env.local', 'changed');
  assert.equal(await store.diff(first.ref), '');
  await store.restore(first.ref);
  assert.equal(read('.env.local'), 'changed');
});


test('undo refuses a hardlink and can retry a binary restore', { skip: unavailable() }, async t => {
  const { timeline, put, path, read } = project(t);
  const bytes = Buffer.from([0, 255, 13, 10, 128]);
  put('file', bytes);
  await timeline().beforeTurn(1);
  put('file', 'changed');
  await timeline().afterTurn(1);
  linkSync(path('file'), path('alias'));
  await assert.rejects(timeline().undo(), /Snapshot operation failed/);
  assert.equal(read('alias'), 'changed');
  rmSync(path('alias'));
  await timeline().undo();
  assert.deepEqual(readFileSync(path('file')), bytes);
});

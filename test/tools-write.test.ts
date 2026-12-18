import assert from 'node:assert/strict';
import fs, { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { mutation } from '../src/agent/tools/mutation.ts';
import { lineDiff, unifiedDiff } from '../src/agent/tools/diff.ts';
import { allTools, ToolRegistry } from '../src/agent/tools/registry.ts';
import { todoStore } from '../src/agent/tools/todo.ts';
import type { ToolContext } from '../src/agent/tools/types.ts';

function project(t: TestContext) {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'tools-')));
  const controller = new AbortController();
  const chunks: string[] = [];
  const ctx: ToolContext = { cwd, signal: controller.signal, sessionId: t.name, readFiles: new Map<string, string>(),
    progress: chunk => chunks.push(chunk) };
  t.after(() => {
    todoStore.delete(ctx.sessionId);
    rmSync(cwd, { recursive: true, force: true });
  });
  const registry = new ToolRegistry();
  for (const tool of allTools()) registry.register(tool);
  const run = (name: string, input: unknown) => registry.run(name, input, ctx);
  const patch = (body: string) => run('apply_patch', { patch: `*** Begin Patch\n${body}\n*** End Patch` });
  const put = (path: string, data: string) => writeFileSync(join(cwd, path), data);
  const get = (path: string) => readFileSync(join(cwd, path), 'utf8');
  return { cwd, ctx, controller, registry, run, put, get, chunks, patch };
}

test('write creates parents and requires a successful read before overwriting', async t => {
  const { run, get, registry, ctx } = project(t);
  const path = 'sub/file';
  const created = await run('write', { path, content: 'hello 🌎\n' });
  assert.deepEqual(created.changes, [{ path, kind: 'added', additions: 1, deletions: 0 }]);
  assert.match((await registry.run('write', { path, content: '' }, { ...ctx, sessionId: 'other', readFiles: new Map() })).output, /Read the file before overwriting it/);
  assert.equal(get(path), 'hello 🌎\n');
  await run('read', { path });
  const result = await run('write', { path, content: '' });
  assert.deepEqual(result.changes, [{ path, kind: 'modified', additions: 0, deletions: 1 }]);
  assert.equal(get(path), '');
});

test('edit requires read, exact matches, context for duplicates and literal replacement', async t => {
  const { run, put, get } = project(t);
  const path = 'file';
  const edit = (oldString: string, newString: string, replaceAll = false) => run('edit', { path, oldString, newString, replaceAll });
  assert.equal((await edit('x', 'y')).ok, false);
  put(path, 'one two two\n');
  assert.match((await edit('one', 'a')).output, /Read/);
  await run('read', { path });
  assert.equal((await edit('one', 'one')).ok, false);
  assert.equal((await edit('missing', 'a')).ok, false);
  assert.match((await edit('two', 'b')).output, /2 matches.*more context/);
  const result = await edit('one', '$&');
  assert.match(result.output, /-one two two\n\+\$& two two/);
  assert.deepEqual(result.changes, [{ path, kind: 'modified', additions: 1, deletions: 1 }]);
  assert.equal((await edit('two', 'b', true)).ok, true);
  assert.equal(get(path), '$& b b\n');
  assert.equal((await edit(' ', '', true)).ok, true);
  assert.equal(get(path), '$&bb\n');
});

test('edit fallback trims trailing whitespace per line and preserves CRLF', async t => {
  const { run, put, get } = project(t);
  put('a', 'head\r\nline  \r\nnext\t\r\ntail\r\n');
  await run('read', { path: 'a' });
  const result = await run('edit', { path: 'a', oldString: 'line\nnext \n', newString: 'new\ntext\n' });
  assert.match(result.output, /whitespace fallback/);
  assert.equal(get('a'), 'head\r\nnew\r\ntext\r\ntail\r\n');
});

test('patch preflights every file and hunk before add, delete and update', async t => {
  const { patch, put, get, cwd, run } = project(t);
  put('old', 'old');
  put('file', 'head\r\na\r\nb\r\nc\r\n');
  for (const path of ['old', 'file']) await run('read', { path });
  const body = '*** Add File: sub/new\n+abc\n*** Delete File: old\n*** Update File: file\n@@ head\n a\n-b\n+B\n@@\n';
  assert.equal((await patch(body + '-missing\n+C')).ok, false);
  assert.equal(get('old'), 'old');
  assert.equal(get('file'), 'head\r\na\r\nb\r\nc\r\n');
  assert.equal(existsSync(join(cwd, 'sub')), false);
  const result = await patch(body + '-c\n+C');
  assert.deepEqual(result.changes, [
    { path: 'sub/new', kind: 'added', additions: 1, deletions: 0 },
    { path: 'old', kind: 'deleted', additions: 0, deletions: 1 },
    { path: 'file', kind: 'modified', additions: 2, deletions: 2 },
  ]);
  assert.equal(get('sub/new'), 'abc\n');
  assert.equal(get('file'), 'head\r\na\r\nB\r\nC\r\n');
  assert.equal(existsSync(join(cwd, 'old')), false);
  for (const bad of ['*** Add File: file\n+x', '*** Delete File: missing', '*** Update File: file\n@@\n?oops',
    '*** Update File: file\n@@ missing\n+a', '*** Delete File: file\n*** Delete File: file']) {
    assert.equal((await patch(bad)).ok, false);
  }
});

test('all file mutations reject path escapes', async t => {
  const { run, patch } = project(t);
  const path = '../escape';
  assert.match((await run('write', { path, content: '' })).output, /outside/);
  assert.match((await run('edit', { path, oldString: 'a', newString: '' })).output, /outside/);
  assert.match((await patch(`*** Add File: ${path}\n+x`)).output, /outside/);
});

test('todo validates before replacing the session checklist', async t => {
  const { run, ctx } = project(t);
  const items = ['pending', 'active', 'done', 'cancelled'].map(status => ({ id: status, text: status, status }));
  const result = await run('todo', { items });
  assert.equal(result.output, '- [ ] pending\n- [>] active\n- [x] done\n- [-] cancelled');
  for (const bad of [null, {}, { items: [items[0], items[0]] }, { items: [{}] },
    { items: [{ id: '1', text: 'a', status: 'unknown' }] }]) {
    assert.equal((await run('todo', bad)).ok, false);
  }
  assert.deepEqual(todoStore.get(ctx.sessionId), items);
});

test('bash streams both pipes, scrubs environment secrets and reports exit codes', async t => {
  const { run, registry, ctx, chunks } = project(t);
  ctx.env = { ...process.env, TEST_SECRET: 'private-' + t.name.length };
  const secret = ctx.env.TEST_SECRET!;
  const command = `echo hello && node -e "console.error(process.env.TEST_SECRET === undefined ? 'env absent' : 'env present'); console.error('${secret}'); process.exitCode=7"`;
  assert.equal(registry.get('bash')!.target({ command }), command);
  const result = await run('bash', { command });
  assert.equal(result.ok, false);
  assert.equal(result.meta?.exitCode, 7, result.output);
  assert.equal(result.meta?.timedOut, false);
  assert.match(result.output, /exit code 7/);
  assert.match(result.output, /env absent/);
  assert.doesNotMatch(result.output, /env present/);
  for (const text of [result.output, chunks.join('')]) {
    assert.match(text, /hello/);
    assert.match(text, /REDACTED/);
    assert.ok(!text.includes(ctx.env.TEST_SECRET!));
  }
  const split = await run('bash', { command: `node -e "const s='${secret}';process.stdout.write(s.slice(0,4));setTimeout(()=>console.log(s.slice(4)),100)"` });
  assert.match(split.output, /REDACTED/);
  assert.ok(!chunks.join('').includes(ctx.env.TEST_SECRET!));
  assert.equal((await run('bash', { command: 'echo ok' })).ok, true);
  assert.equal((await run('bash', { command, timeoutMs: 600001 })).ok, false);
  const big = await run('bash', { command: `node -e "console.log('x'.repeat(80000))"` });
  assert.ok(big.truncated);
  assert.match(big.output, /truncated.*\nexit code 0/);
});

const sleep = 'node -e "console.log(process.pid); setTimeout(()=>{}, 30000)" && echo finished';

// A killed process can linger briefly, or as an unreaped zombie on Linux CI, before the kernel drops it.
async function gone(pid: number, deadline = Date.now() + 5000): Promise<boolean> {
  try {
    process.kill(pid, 0);
    if (process.platform === 'linux' && readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ').at(-1)?.startsWith('Z')) return true;
  } catch {
    return true;
  }
  if (Date.now() > deadline) return false;
  await new Promise(resolve => setTimeout(resolve, 100));
  return gone(pid, deadline);
}

test('bash timeout terminates the sleeping descendant', async t => {
  const { run } = project(t);
  const result = await run('bash', { command: sleep, timeoutMs: 2000 });
  assert.equal(result.meta?.timedOut, true, result.output);
  assert.match(result.output, /timed out after 2s/);
  assert.ok(Number(result.meta?.durationMs) < 15000, 'child must not finish its 30-second sleep');
  const pid = Number.parseInt(result.output, 10);
  assert.ok(pid > 0);
  assert.equal(await gone(pid), true, `process ${pid} still running after the timeout kill`);
});

test('bash aborts from live progress before timeout', async t => {
  const { run, ctx, controller } = project(t);
  ctx.progress = () => controller.abort();
  const result = await run('bash', { command: sleep, timeoutMs: 5000 });
  assert.equal(result.ok, false);
  assert.equal(result.meta?.timedOut, false);
  assert.match(result.output, /aborted/);
});

test('line LCS counts, large-file fallback and unified ranges', () => {
  assert.deepEqual(lineDiff('a\nb\nc\nd\n', 'b\nc\ne\nf\n'), { additions: 2, deletions: 2 });
  assert.deepEqual(lineDiff('', 'a\n'), { additions: 1, deletions: 0 });
  assert.deepEqual(lineDiff('a\n'.repeat(5001), 'b\n'.repeat(5002)), { additions: 5002, deletions: 5001 });
  assert.equal(unifiedDiff('f', 'a\nb\nc\n', 'a\nB\nc\n'), '--- a/f\n+++ b/f\n@@ -1,3 +1,3 @@\n a\n-b\n+B\n c\n');
  assert.equal(unifiedDiff('f', 'a\nb\nc\n', 'A\nb\nC\n', 0), '--- a/f\n+++ b/f\n@@ -1,1 +1,1 @@\n-a\n+A\n@@ -3,1 +3,1 @@\n-c\n+C\n');
  assert.match(unifiedDiff('f', '', 'a'), /@@ -0,0 \+1,1 @@\n\+a\n\\ No newline/);
});


test('protected content never reaches tool results or patch diffs', async t => {
  const { put, get, run, patch } = project(t);
  const path = '.env';
  put(path, 'hidden-canary');
  for (const result of [
    await run('read', { path }), await run('write', { path, content: 'new' }),
    await run('edit', { path, oldString: 'old', newString: 'new' }),
    await patch('*** Delete File: ' + path), await run('bash', { command: 'cat .env' }),
  ]) {
    assert.equal(result.ok, false);
    assert.match(result.output, /Protected file/);
    assert.doesNotMatch(result.output, /hidden-canary/);
  }
  assert.equal(get(path), 'hidden-canary');
});

test('admission precedes every mutation including earlier files in a patch', async t => {
  const { put, get, run, patch, cwd } = project(t);
  const path = 'index.jsx';
  const content = 'VITE_SECRET=unsafe';
  put(path, 'safe');
  await run('read', { path });
  for (const result of [
    await run('write', { path, content }),
    await run('edit', { path, oldString: 'safe', newString: content }),
    await patch('*** Add File: other\n+ok\n*** Update File: index.jsx\n@@\n-safe\n+' + content),
  ]) assert.match(result.output, /Critical client-side/);
  assert.equal(get(path), 'safe');
  assert.equal(existsSync(join(cwd, 'other')), false);
});

test('patch requires each existing target to be read and forgets deleted paths', async t => {
  const { put, run, patch, get, ctx } = project(t);
  const path = 'note';
  put(path, 'one');
  const update = '*** Update File: note\n@@\n-one\n+two';
  const remove = '*** Delete File: note';
  for (const section of [update, remove]) {
    const result = await patch(section);
    assert.equal(result.ok, false);
    assert.match(result.output, /note.*Read/);
    assert.equal(get(path), 'one');
  }
  await run('read', { path });
  for (const section of [update, remove]) assert.equal((await patch(section)).ok, true);
  assert.equal(ctx.readFiles.size, 0);
});

test('ranged reads detect external changes beyond the range across all mutations', async t => {
  const { put, run, patch, get } = project(t);
  const path = 'note';
  put(path, 'one\r\ntwo');
  await run('read', { path, limit: 1 });
  const changed = 'one\r\nnew';
  put(path, changed);
  const replace = () => run('edit', { path, oldString: 'one', newString: 'a\nb' });
  for (const result of [
    await replace(), await run('write', { path, content: 'lost' }),
    await patch('*** Delete File: note'), await patch('*** Update File: note\n@@\n-one\n+two'),
  ]) {
    assert.equal(result.ok, false);
    assert.match(result.output, /stale.*re-read note/i);
  }
  assert.equal(get(path), changed);
  await run('read', { path });
  assert.equal((await replace()).ok, true);
  assert.equal(get(path), 'a\r\nb\r\nnew');
});

test('own creation and overwrite refresh the next edit', async t => {
  const { run, get } = project(t);
  const path = 'mine';
  for (const content of ['first', 'second']) assert.equal((await run('write', { path, content })).ok, true);
  assert.equal((await run('edit', { path, oldString: 'second', newString: 'third' })).ok, true);
  assert.equal(get(path), 'third');
});


test('directory junction cannot redirect creation or reads', async t => {
  const { cwd, run } = project(t);
  const outside = project(t);
  outside.put('file', 'outside');
  fs.symlinkSync(outside.cwd, join(cwd, 'alias'), process.platform === 'win32' ? 'junction' : 'dir');
  assert.equal((await run('read', { path: 'alias/file' })).ok, false);
  assert.equal((await run('write', { path: 'alias/new', content: 'bad' })).ok, false);
  assert.equal(existsSync(join(outside.cwd, 'new')), false);
});

for (const kind of ['symlink', 'hardlink'] as const) {
  test(kind + ' is refused by all mutations even after a read', async t => {
    const { cwd, run, put, get, patch } = project(t);
    const path = 'alias';
    const alias = join(cwd, path);
    put('original', 'old');
    const original = join(cwd, 'original');
    if (kind === 'hardlink') fs.linkSync(original, alias);
    else {
      try {
        fs.symlinkSync(original, alias, 'file');
      } catch (error) {
        if (!['EPERM', 'EACCES', 'ENOSYS'].includes((error as NodeJS.ErrnoException).code!)) throw error;
        return t.skip('OS denied file symlink creation');
      }
    }
    assert.ok((await run('read', { path })).ok);
    assert.equal((await run('write', { path, content: 'bad' })).ok, false);
    assert.equal((await run('edit', { path, oldString: 'old', newString: 'bad' })).ok, false);
    assert.equal((await patch('*** Delete File: alias')).ok, false);
    assert.equal(get(path), 'old');
    if (kind === 'symlink') {
      fs.unlinkSync(alias);
      const outside = project(t);
      outside.put('file', 'outside');
      fs.symlinkSync(join(outside.cwd, 'file'), alias);
      assert.equal((await run('read', { path })).ok, false);
      assert.equal((await run('write', { path, content: 'bad' })).ok, false);
      assert.equal(outside.get('file'), 'outside');
    }
  });
}

for (const exists of [true, false]) {
  test('swap after fsync refuses publication and cleans staging file, existing=' + exists, t => {
    const { cwd, put, get } = project(t);
    if (exists) put('file', 'old');
    const target = mutation(cwd, 'file');
    const sync = fs.fsyncSync;
    t.mock.method(fs, 'fsyncSync', (fd: number) => {
      sync(fd);
      if (exists) fs.renameSync(target.abs, join(cwd, 'original'));
      put('file', 'concurrent');
    });
    assert.throws(() => target.save('unsafe'), /changed/);
    assert.equal(get('file'), 'concurrent');
    if (exists) assert.equal(get('original'), 'old');
    assert.equal(fs.readdirSync(cwd).length, exists ? 2 : 1);
  });
}

test('replacement preserves permissions and CRLF while changing identity', async t => {
  const { cwd, put, run, get } = project(t);
  const path = 'script';
  const file = join(cwd, path);
  put(path, 'one\r\ntwo\r\n');
  fs.chmodSync(file, 0o751);
  const before = fs.statSync(file, { bigint: true });
  await run('read', { path });
  assert.ok((await run('edit', { path, oldString: 'two', newString: 'three\nfour' })).ok);
  const after = fs.statSync(file, { bigint: true });
  assert.notEqual(after.ino, before.ino);
  assert.equal(after.mode, before.mode);
  assert.equal(get(path), 'one\r\nthree\r\nfour\r\n');
});

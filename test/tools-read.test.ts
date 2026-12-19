import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { resolveExecutable } from '../src/exec-path.ts';
import { readOnlyTools, ToolRegistry } from '../src/agent/tools/registry.ts';
import type { ToolContext } from '../src/agent/tools/types.ts';
import { capOutput, globToMatcher, isBinary, listProjectFiles, resolveInside } from '../src/agent/tools/util.ts';

function project(t: TestContext) {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'tools-')));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const controller = new AbortController();
  const ctx: ToolContext = { cwd, signal: controller.signal, sessionId: 'test', readFiles: new Map<string, string>() };
  const registry = new ToolRegistry();
  for (const tool of readOnlyTools()) registry.register(tool);
  function write(file: string, data = 'hello') {
    const abs = join(cwd, file);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, data);
    return abs;
  }
  const run = (name: string, input: unknown) => registry.run(name, input, ctx);
  return { cwd, ctx, controller, registry, write, run };
}

test('resolveInside confines relative, absolute and not-yet-created paths', async t => {
  const { cwd, run } = project(t);
  const file = join(cwd, 'new', 'file');
  assert.equal(resolveInside(cwd, file), file);
  assert.equal(resolveInside(cwd, 'new/file'), file);
  for (const path of ['../escape', `${cwd}-other`, ' ', 'bad\0name']) {
    assert.throws(() => resolveInside(cwd, path), RangeError);
    assert.equal((await run('list', { path })).ok, false);
  }
});

test('links cannot redirect a read or a future file outside the root', async t => {
  const { cwd, ctx, run } = project(t);
  const outside = project(t);
  outside.write('file');
  try {
    symlinkSync(outside.cwd, join(cwd, 'link'), process.platform === 'win32' ? 'junction' : 'dir');
  } catch (error) {
    if (!['EPERM', 'EACCES', 'ENOSYS'].includes((error as NodeJS.ErrnoException).code!)) throw error;
    return t.skip('Cannot create a directory link');
  }
  assert.throws(() => resolveInside(cwd, 'link/new/file'), /outside/);
  assert.equal((await run('read', { path: 'link/file' })).ok, false);
  assert.equal(ctx.readFiles.size, 0);
});

test('git includes tracked and untracked files but honors ignore rules', async t => {
  let git: string;
  try {
    git = resolveExecutable('git');
  } catch {
    return t.skip('Git unavailable');
  }
  const { cwd, ctx, write } = project(t);
  execFileSync(git, ['init', '-q'], { cwd });
  write('tracked.txt');
  execFileSync(git, ['add', 'tracked.txt'], { cwd });
  write('.gitignore', '*.txt\n');
  write('skip.txt');
  write('src/a b.ts');
  assert.deepEqual(await listProjectFiles(cwd, ctx.signal), ['.gitignore', 'src/a b.ts', 'tracked.txt']);
  assert.deepEqual(await listProjectFiles(join(cwd, 'src'), ctx.signal), ['a b.ts']);
});

test('an invalid Git marker cannot make listings bypass Git ignore rules', async t => {
  const { cwd, ctx, write } = project(t);
  write('.git', 'invalid git file');
  write('src/file.ts');
  await assert.rejects(listProjectFiles(join(cwd, 'src'), ctx.signal));
});

test('read counts CRLF lines, numbers ranges and records successful reads only', async t => {
  const { ctx, run, write } = project(t);
  const abs = write('file', `first\r\nsecond\r\n${'x'.repeat(2001)}\r\nlast\r\n`);
  const result = await run('read', { path: 'file', offset: 2, limit: 2 });
  assert.equal(result.output, `2\tsecond\n3\t${'x'.repeat(2000)}`);
  assert.equal(result.truncated, true);
  assert.equal(result.meta?.lines, 2);
  assert.equal(result.meta?.totalLines, 4);
  write('binary', 'a\0b');
  assert.match((await run('read', { path: 'binary' })).output, /binary/i);
  assert.equal((await run('read', { path: '.' })).ok, false);
  assert.deepEqual([...ctx.readFiles.keys()], [abs]);
  assert.equal(isBinary(Buffer.alloc(8193, 1).fill(0, 8192)), false);
});

test('missing read ranks up to five basename suggestions', async t => {
  const { write, run } = project(t);
  for (const path of ['src/main.ts', 'a', 'b', 'c', 'd', 'zzz-unrelated']) write(path);
  const result = await run('read', { path: 'man.ts' });
  assert.equal(result.ok, false);
  assert.match(result.output, /Did you mean: src\/main.ts, /);
  assert.doesNotMatch(result.output, /unrelated/);
});

test('list renders directories before files and respects depth and scope', async t => {
  const { write, run } = project(t);
  for (const file of ['a', 'src/b', 'src/a', 'src/z/deep', 'build/x', 'node_modules/x', '.venv/y']) write(file);
  assert.equal((await run('list', {})).output, 'src/\n  z/\n  a\n  b\na');
  assert.equal((await run('list', { path: 'src', depth: 1 })).output, 'z/\na\nb');
});

test('glob translates segments, alternatives, classes and literal punctuation', () => {
  const matcher = globToMatcher('**/*.ts');
  for (const file of ['a.ts', 'src/a/b.ts']) assert.ok(matcher.test(file));
  assert.equal(matcher.test('aXts'), false);
  assert.equal(matcher.test('A.TS'), process.platform === 'win32');
  const choices = globToMatcher('src/{a,b}/*.ts');
  assert.ok(choices.test('src/b/file.ts'));
  assert.ok(!choices.test('src/a/sub/file.ts'));
  assert.ok(!choices.test('src/c/file.ts'));
  assert.ok(globToMatcher('[ab]?.(ts)').test('a1.(ts)'));
  assert.ok(!globToMatcher('?.ts').test('ab.ts'));
  assert.ok(globToMatcher('src/**').test('src/a/b'));
});

test('glob orders scoped repo paths by mtime and limits large result sets', async t => {
  const { write, run } = project(t);
  write('other.ts');
  const old = write('src/a.ts');
  utimesSync(old, 100, 100);
  write('src/b.ts');
  assert.equal((await run('glob', { path: 'src', pattern: '?.ts' })).output, 'src/b.ts\nsrc/a.ts');
  for (let i = 0; i < 201; i++) write(`more/${i}.ts`);
  const result = await run('glob', { pattern: '**/*.ts' });
  assert.equal(result.output.split('\n').length, 200);
  assert.equal(result.truncated, true);
});

test('grep groups matching lines, respects flags and skips large and binary files', async t => {
  const { write, run } = project(t);
  write('src/a.ts', 'one\nONE\nno');
  write('src/b.ts', 'one');
  write('src/c.ts', 'one\0');
  write('src/d.ts', 'one\n' + 'x'.repeat(2 * 1024 * 1024));
  write('src/e.js', 'one');
  const input = { pattern: '^one', include: '*.ts', ignoreCase: true };
  const result = await run('grep', input);
  assert.equal(result.output, 'src/a.ts:1: one\nsrc/a.ts:2: ONE\nsrc/b.ts:1: one');
  assert.equal(result.meta?.matches, 3);
  assert.equal(result.meta?.files, 2);
  assert.equal(result.truncated, false);
  const limited = await run('grep', { ...input, maxResults: 1 });
  assert.equal(limited.output, 'src/a.ts:1: one');
  assert.equal(limited.truncated, true);
  assert.equal((await run('grep', { pattern: '[' })).ok, false);
});

test('grep observes cancellation between files', async t => {
  const { write, run, controller } = project(t);
  write('a');
  write('b');
  const readFile = fs.readFile;
  const reads = t.mock.method(fs, 'readFile', async (path: string) => {
    const data = await readFile(path);
    controller.abort();
    return data;
  });
  assert.match((await run('grep', { pattern: 'hello' })).output, /abort/i);
  assert.equal(reads.mock.callCount(), 1);
});

test('capOutput counts omitted lines without splitting UTF-8 characters', () => {
  assert.deepEqual(capOutput('ok'), { text: 'ok', truncated: false });
  assert.deepEqual(capOutput('one\ntwo\nthree', { maxLines: 1 }), {
    text: 'one\n[truncated: 2 more lines]', truncated: true,
  });
  assert.equal(capOutput('a😀b', { maxBytes: 4 }).text, 'a\n[truncated: 1 more lines]');
});

test('registry exposes schemas, rejects duplicates, validates, times and scrubs errors', async t => {
  const { registry, run } = project(t);
  const read = registry.get('read')!;
  assert.equal(registry.list().length, 4);
  assert.throws(() => registry.register(read), /duplicate/i);
  assert.deepEqual(registry.describeForModel()[0], {
    name: 'read', description: read.description, parameters: read.parameters,
  });
  for (const tool of registry.list()) {
    const input = { path: 'src', pattern: 'a' };
    assert.equal(tool.target(input), 'src');
    assert.ok(tool.title(input).includes(tool.name.slice(1)));
  }
  for (const bad of [null, [], {}, { path: 1 }, { path: '.', offset: 0 }, { path: '.', other: true }]) {
    const result = await run('read', bad);
    assert.equal(result.ok, false);
    assert.match(result.output, /^Error: /);
    assert.equal(typeof result.meta?.durationMs, 'number');
  }
  assert.equal((await run('unknown', {})).ok, false);
  registry.register({ ...read, name: 'broken', async execute() { throw new Error(`${homedir()}/file`); } });
  assert.equal((await run('broken', { path: '.' })).output, 'Error: ~/file');
});

test('glob and grep say so explicitly when nothing matches', async t => {
  const { registry, ctx, write } = project(t);
  write('src/a.ts', 'const a = 1;\n');
  const glob = await registry.run('glob', { pattern: '**/*.py' }, ctx);
  assert.equal(glob.ok, true);
  assert.equal(glob.output, 'No files found');
  const grep = await registry.run('grep', { pattern: 'nothing-here' }, ctx);
  assert.equal(grep.ok, true);
  assert.equal(grep.output, 'No matches found');
  assert.deepEqual(grep.meta?.matches, 0);
});

test('optional string inputs given as empty or null are treated as not given', async t => {
  const { run, write } = project(t);
  write('src/a.ts', 'export const a = 1;\n');
  const list = await run('list', { path: '', depth: 1 });
  assert.equal(list.ok, true);
  assert.match(list.output, /src\//);
  const grep = await run('grep', { pattern: 'export', path: null, include: '' });
  assert.equal(grep.ok, true);
  assert.match(grep.output, /src\/a\.ts:1/);
  assert.equal((await run('glob', { pattern: '' })).ok, false);
});


test('protected paths are labelled and excluded from searches', async t => {
  const { write, run } = project(t);
  write('.env', 'canary-text');
  write('open', 'canary-visible');
  const result = await run('grep', { pattern: 'canary' });
  assert.match(result.output, /canary-visible/);
  assert.doesNotMatch(result.output, /canary-text/);
  for (const tool of ['glob', 'list']) {
    assert.match((await run(tool, tool === 'glob' ? { pattern: '**/*' } : {})).output, /\.env \[protected\]/);
  }
});

test('directory links cannot disguise protected files', async t => {
  const { cwd, write, run } = project(t);
  write('.aws/config', 'hidden');
  symlinkSync(join(cwd, '.aws'), join(cwd, 'alias'), process.platform === 'win32' ? 'junction' : 'dir');
  assert.match((await run('read', { path: 'alias/config' })).output, /Protected file/);
});

import assert from 'node:assert/strict';
import { linkSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { CompletionEvidence } from '../src/agent/completion.ts';
import { digest } from '../src/agent/tools/read.ts';
import type { FileChange } from '../src/agent/tools/types.ts';

const change = (path: string, kind: FileChange['kind'] = 'modified'): FileChange => ({ path, kind, additions: 1, deletions: 0 });

function setup(t: TestContext) {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'completion-')));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const controller = new AbortController();
  const ctx = { cwd, signal: controller.signal, sessionId: 'test', readFiles: new Map<string, string>() };
  const write = (path: string, content: string) => {
    const file = join(cwd, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content);
  };
  return { cwd, ctx, write, controller };
}

test('candidate hashes sorted relative paths, raw contents and deletions against the turn baseline', async t => {
  const { cwd, ctx, write } = setup(t);
  write('z.txt', 'preexisting dirty content');
  write('b.txt', 'original');
  const evidence = await CompletionEvidence.start(ctx);
  assert.equal(await evidence.status(), undefined);
  assert.deepEqual(await evidence.candidate(), { changed: false, hash: digest('[]') });
  write('z.txt', 'modified');
  write('a.txt', 'new\r\n');
  rmSync(join(cwd, 'b.txt'));
  const hash = digest(JSON.stringify([['a.txt', digest('new\r\n')], ['b.txt', null], ['z.txt', digest('modified')]]));
  assert.deepEqual(await evidence.candidate(), { changed: true, hash });
  assert.deepEqual(await evidence.status(), { status: 'unverified', candidateHash: hash });
  const attempt = await evidence.begin('node --test tests/one.test.ts');
  assert.ok(attempt);
  const record = await evidence.finish(attempt, 0);
  assert.deepEqual(record, { command: attempt.command, candidateHash: hash, candidateUnchanged: true, exitCode: 0, at: record.at });
  assert.ok(Number.isFinite(Date.parse(record.at)));
  assert.deepEqual(await evidence.status(), { status: 'verified', candidateHash: hash });
  write('z.txt', 'edited after test');
  assert.equal((await evidence.status())?.status, 'stale');
});

test('latest check supersedes earlier results and changed-during-check evidence stays ineligible', async t => {
  const { cwd, ctx, write } = setup(t);
  const evidence = await CompletionEvidence.start(ctx);
  write('note.txt', 'changed');
  const run = async (code: number) => {
    const attempt = await evidence.begin('npm test');
    assert.ok(attempt);
    return evidence.finish(attempt, code);
  };
  await run(0);
  assert.equal((await evidence.status())?.status, 'verified');
  const failed = await run(1);
  assert.equal((await evidence.status())?.status, 'failed');
  assert.equal(failed.exitCode, 1);
  const attempt = await evidence.begin('npm run typecheck');
  assert.ok(attempt);
  write('note.txt', 'changed by checks');
  const changedDuringCheck = await evidence.finish(attempt, 0);
  assert.equal(changedDuringCheck.candidateHash, failed.candidateHash);
  assert.equal(changedDuringCheck.candidateUnchanged, false);
  assert.equal((await evidence.status())?.status, 'stale');
  write('note.txt', 'changed');
  assert.equal((await evidence.status())?.status, 'stale');
  await run(0);
  assert.equal((await evidence.status())?.status, 'verified');
  linkSync(join(cwd, 'note.txt'), join(cwd, 'hardlink.txt'));
  assert.equal(await evidence.begin('npm test'), undefined);
  rmSync(join(cwd, 'hardlink.txt'));
  assert.equal((await evidence.status())?.status, 'unverified');
});

test('candidate scope excludes private files and live data directories, and includes explicitly touched ignored files', async t => {
  const { cwd, ctx, write } = setup(t);
  const evidence = await CompletionEvidence.start(ctx, [join(cwd, 'data')]);
  write('.env', 'placeholder');
  write('data/events.jsonl', 'event');
  assert.equal(await evidence.status(), undefined);
  write('data-other/events.jsonl', 'normal file');
  assert.equal((await evidence.status())?.status, 'unverified');
  rmSync(join(cwd, 'data-other/events.jsonl'));
  write('dist/out.txt', 'created');
  assert.equal(await evidence.status(), undefined);
  evidence.observeChanges([change('dist/out.txt', 'added')]);
  assert.equal((await evidence.status())?.status, 'unverified');
  rmSync(join(cwd, 'dist/out.txt'));
  evidence.observeChanges([change('dist/out.txt', 'deleted')]);
  assert.equal(await evidence.status(), undefined);
  evidence.observeChanges([change('dist/preexisting.txt', 'deleted')]);
  assert.deepEqual(await evidence.candidate(), { changed: true, hash: digest(JSON.stringify([['dist/preexisting.txt', null]])) });
  evidence.observeChanges([change('.env')]);
  assert.deepEqual(await evidence.status(), { status: 'unverified' });
});

test('only simple check recipes are eligible and cancellation cannot start a check', async t => {
  const { ctx, controller } = setup(t);
  const evidence = await CompletionEvidence.start(ctx);
  for (const command of ['npm test', 'npm run typecheck', 'pnpm run test:unit', 'tsc --noEmit', 'npx tsc --noEmit',
    'node --test', 'node --test test/smoke.test.ts', 'python -m pytest', 'pytest', 'cargo test', 'go test ./...']) {
    assert.ok(await evidence.begin(command), command);
  }
  for (const command of ['echo npm test', 'npm test || true', 'npm test && echo ok', 'npm test;', 'npm test > log',
    'npm test --if-present', 'npm run build', 'node --test --test-only', 'node --test ../outside.test.ts',
    'npm test\ntrue', 'npm test $ARGS', './npm test', 'true']) {
    assert.equal(await evidence.begin(command), undefined, command);
  }
  controller.abort();
  assert.equal(await evidence.begin('npm test'), undefined);
  assert.equal(await evidence.status(), undefined);
});

test('unsafe and unavailable snapshots fail closed without throwing', async t => {
  const { cwd, ctx, write } = setup(t);
  const evidence = await CompletionEvidence.start(ctx);
  write('normal.txt', 'normal');
  linkSync(join(cwd, 'normal.txt'), join(cwd, 'hardlink.txt'));
  assert.equal(await evidence.candidate(), undefined);
  assert.equal(await evidence.begin('npm test'), undefined);
  assert.deepEqual(await evidence.status(), { status: 'unverified' });
  const unavailable = await CompletionEvidence.start(ctx);
  assert.equal(await unavailable.candidate(), undefined);
  assert.deepEqual(await unavailable.status(), { status: 'unverified' });
  evidence.observeChanges([change('../outside.txt')]);
  assert.deepEqual(await evidence.status(), { status: 'unverified' });
});

import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import test from 'node:test';
import { resolveExecutable } from '../src/exec-path.ts';

test('absolute executables are checked and relative paths are rejected', () => {
  assert.equal(resolveExecutable(process.execPath), process.execPath);
  assert.throws(() => resolveExecutable(join(process.execPath, 'missing')), /missing or inaccessible/);
  assert.throws(() => resolveExecutable(tmpdir()), /missing or inaccessible/);
  for (const name of ['', './node', '..\\node', 'bin/node']) {
    assert.throws(() => resolveExecutable(name), /name or absolute path/);
  }
});

test('PATH lookup skips unusable entries, honors extension order and pins the first match', t => {
  const root = mkdtempSync(join(tmpdir(), 'exec path-'));
  const { PATH, PATHEXT } = process.env;
  t.after(() => {
    if (PATH === undefined) delete process.env.PATH;
    else process.env.PATH = PATH;
    if (PATHEXT === undefined) delete process.env.PATHEXT;
    else process.env.PATHEXT = PATHEXT;
    rmSync(root, { recursive: true, force: true });
  });
  const name = 'flakeledger-probe';
  const file = process.platform === 'win32' ? `${name}.EXE` : name;
  const first = join(root, 'first');
  mkdirSync(first);
  if (process.platform === 'win32') {
    process.env.PATHEXT = '.EXE;.CMD';
    writeFileSync(join(root, `${name}.CMD`), '');
  } else {
    writeFileSync(join(first, file), '', { mode: 0o600 });
  }
  const expected = join(root, file);
  writeFileSync(expected, '', { mode: 0o700 });
  process.env.PATH = ['', '.', first, `"${root}"`].join(delimiter);
  assert.equal(resolveExecutable(name), expected);
  assert.equal(resolveExecutable(file), expected);
  process.env.PATH = '';
  assert.equal(resolveExecutable(name), expected);
  assert.throws(() => resolveExecutable('missing-probe'), /not found on PATH: missing-probe/);
});

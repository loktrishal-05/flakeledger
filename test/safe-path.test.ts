import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { main } from '../src/cli.ts';
import { safePath } from '../src/safe-path.ts';

const base = fs.realpathSync(process.cwd());

test('safePath confines nested files and rejects traversal and invalid names', () => {
  for (const input of ['', 'a\0b', '../x', 'a/../../x', 'a/../x', '..\\x', `${base}-outside`]) {
    assert.throws(() => safePath(base, input), RangeError);
  }
  assert.equal(safePath(base, '.'), base);
  assert.equal(safePath(base, 'runs/example/report.md'), join(base, 'runs', 'example', 'report.md'));
});

test('safePath rejects a linked directory before creating an output', t => {
  const stat = t.mock.method(fs, 'lstatSync', () => ({ isSymbolicLink: () => true }));
  assert.throws(() => safePath(base, 'link/report.md'), /Symbolic link/);
  assert.equal(stat.mock.calls[0]?.arguments[0], join(base, 'link'));
});

test('CLI confines both paths and the temp run exception still rejects parent segments', async t => {
  t.mock.method(console, 'error', () => {});
  const original = process.env.FLAKELEDGER_ALLOW_ABSOLUTE_RUNDIR;
  t.after(() => {
    if (original === undefined) delete process.env.FLAKELEDGER_ALLOW_ABSOLUTE_RUNDIR;
    else process.env.FLAKELEDGER_ALLOW_ABSOLUTE_RUNDIR = original;
  });
  delete process.env.FLAKELEDGER_ALLOW_ABSOLUTE_RUNDIR;
  assert.equal(await main(['report', '--run-dir', `${base}-outside`]), 2);
  assert.equal(await main(['redteam', '--out', '../report.json']), 2);
  process.env.FLAKELEDGER_ALLOW_ABSOLUTE_RUNDIR = '1';
  assert.equal(await main(['report', '--run-dir', `${tmpdir()}/a/../x`]), 2);
  assert.equal(await main(['redteam', '--out', `${base}-outside`]), 2);
});

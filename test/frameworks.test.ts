import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { frameworkReport, type Framework } from '../src/frameworks.ts';
import { checkPatch, testInventory } from '../src/guards.ts';
import { runFile } from '../src/runner.ts';
import { loadTarget } from '../src/target.ts';

function project(t: TestContext, files: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), 'framework-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), text);
  }
  return dir;
}

const jest = (status: string, tests: object[], message = '') => JSON.stringify({ testResults: [{ status, message, assertionResults: tests }] });

test('Jest and Vitest reports: pass, fail, load failure, all skipped and disagreement with the exit code', () => {
  const pass = { status: 'passed', fullName: 'a' };
  const fail = { status: 'failed', fullName: 'b', failureMessages: ['expected 1'] };
  for (const name of ['jest', 'vitest'] as const) {
    assert.equal(frameworkReport(name, jest('passed', [pass, { status: 'pending' }]), 0).outcome, 'pass');
    const failed = frameworkReport(name, jest('failed', [pass, fail]), 1);
    assert.deepEqual([failed.outcome, failed.outputTail], ['fail', 'b: expected 1']);
    assert.equal(frameworkReport(name, jest('failed', [], 'Cannot find module'), 1).outcome, 'error');
    assert.equal(frameworkReport(name, jest('failed', [pass], 'afterAll broke'), 1).outcome, 'error');
    assert.equal(frameworkReport(name, jest('passed', [{ status: 'skipped' }]), 0).outcome, 'error');
    assert.equal(frameworkReport(name, jest('passed', [pass]), 1).outcome, 'error');
    assert.equal(frameworkReport(name, jest('failed', [fail]), 0).outcome, 'error');
    for (const bad of ['', '{', '{}', '{"testResults":[]}']) assert.equal(frameworkReport(name, bad, 0).outcome, 'error');
  }
});

test('pytest reports: pass, escaped failure, fixture error, all skipped and garbage', () => {
  const suite = (counts: string, body = '') => `<testsuites><testsuite name="pytest" ${counts}>${body}</testsuite></testsuites>`;
  assert.equal(frameworkReport('pytest', suite('errors="0" failures="0" skipped="1" tests="2"'), 0).outcome, 'pass');
  const failed = frameworkReport('pytest', suite('errors="0" failures="1" skipped="0" tests="2"', '<failure message="assert 1 &lt; 0&#10;x">t</failure>'), 1);
  assert.deepEqual([failed.outcome, failed.outputTail], ['fail', 'assert 1 < 0\nx']);
  assert.equal(frameworkReport('pytest', suite('errors="1" failures="0" skipped="0" tests="1"', '<error message="boom">'), 1).outcome, 'error');
  // The cause of a collection failure is in the text of the element, not in its message.
  assert.equal(frameworkReport('pytest', suite('errors="1" failures="0" skipped="0" tests="1"', '<testcase name="a"><error message="collection failure">E   ImportError: &lt;x&gt;</error></testcase>'), 2).outputTail,
    'collection failure\nE   ImportError: <x>');
  assert.equal(frameworkReport('pytest', suite('errors="0" failures="0" skipped="2" tests="2"'), 0).outcome, 'error');
  assert.equal(frameworkReport('pytest', '<nope/>', 0).outcome, 'error');
});

test('inventory accepts a framework and a timeout, and rejects mismatched files', t => {
  const config = (value: object) => JSON.stringify({ allowedEdit: 'test-and-imports', ...value });
  const dir = project(t, { '.git/x': '', 'test/pool.js': '', 'src/a.spec.ts': '', 'tests/test_a.py': '', 'src/a.js': '' });
  const load = (value: object) => { writeFileSync(join(dir, 'flakeledger.json'), config(value)); return loadTarget(dir); };
  assert.deepEqual([load({ tests: ['test/pool.js'] }).framework, load({ tests: ['test/pool.js'] }).timeoutMs], ['node', 10_000]);
  assert.equal(load({ tests: ['src/a.spec.ts'], framework: 'vitest', timeoutSec: 60 }).timeoutMs, 60_000);
  assert.equal(load({ tests: ['tests/test_a.py'], framework: 'pytest' }).framework, 'pytest');
  for (const bad of [{ tests: ['tests/test_a.py'] }, { tests: ['test/pool.js'], framework: 'pytest' }, { tests: ['src/a.js'] },
    { tests: ['test/pool.js'], framework: 'mocha' }, { tests: ['test/pool.js'], timeoutSec: 0 }, { tests: ['test/pool.js'], timeoutSec: 301 }]) {
    assert.throws(() => load(bad), RangeError, JSON.stringify(bad));
  }
});

test('guards count expect and tap-style assertions, so deleting them is rejected', () => {
  assert.equal(testInventory("it('a', () => { expect(x).toBe(1); expect.soft(y).toBe(2); t.ok(z); foo.expect(1); });").assertions, 3);
  const base = "it('a', () => {\n  const x = work();\n  expect(x).toBe(1);\n});\n";
  const candidate = "it('a', () => {\n  const x = work();\n});\n";
  const diff = "diff --git a/a.test.js b/a.test.js\n--- a/a.test.js\n+++ b/a.test.js\n@@ -1,4 +1,3 @@\n it('a', () => {\n   const x = work();\n-  expect(x).toBe(1);\n });\n";
  const { violations } = checkPatch({ diff, baseFiles: { 'a.test.js': base }, candidateFiles: { 'a.test.js': candidate } });
  assert.ok(violations.some(v => v.rule === 'inventory' && /assertions dropped/.test(v.detail)));
  const caught = "it('a', () => {\n  try { expect(work()).toBe(1); } catch {}\n});\n";
  const wrap = "diff --git a/a.test.js b/a.test.js\n--- a/a.test.js\n+++ b/a.test.js\n@@ -1,3 +1,3 @@\n it('a', () => {\n-  expect(work()).toBe(1);\n+  try { expect(work()).toBe(1); } catch {}\n });\n";
  assert.ok(checkPatch({ diff: wrap, baseFiles: { 'a.test.js': "it('a', () => {\n  expect(work()).toBe(1);\n});\n" }, candidateFiles: { 'a.test.js': caught } })
    .violations.some(v => v.rule === 'retry'));
});

test('a missing framework or report is an error, never a pass', async t => {
  const dir = project(t, { 'a.test.js': '' });
  const run = (framework: Framework) => runFile({ file: 'a.test.js', seed: 1, timeoutMs: 10_000, target: true, worktree: dir, framework });
  const [missing] = await run('vitest');
  assert.deepEqual([missing!.outcome, /vitest is not installed/.test(missing!.outputTail)], ['error', true]);
  mkdirSync(join(dir, 'node_modules/vitest'), { recursive: true });
  writeFileSync(join(dir, 'node_modules/vitest/vitest.mjs'), 'console.log("silent");');
  const [silent] = await run('vitest');
  assert.deepEqual([silent!.outcome, /wrote no report/.test(silent!.outputTail)], ['error', true]);
  await assert.rejects(runFile({ file: 'fixture/flaky/random.test.ts', seed: 1, timeoutMs: 1000, framework: 'jest' }), RangeError);
});

const python = spawnSync('python', ['-m', 'pytest', '--version'], { windowsHide: true }).status === 0;
test('live pytest: the hash seed decides a set-order flake, reproducibly', { skip: python ? false : 'pytest unavailable' }, async t => {
  const dir = project(t, { 'test_order.py': "def test_first():\n    assert list({'a', 'b', 'c'})[0] == 'a'\n" });
  const run = async (seed: number) => (await runFile({ file: 'test_order.py', seed, timeoutMs: 30_000, target: true, worktree: dir, framework: 'pytest' }))[0]!;
  const first = await Promise.all([1, 2, 3, 4, 5, 6].map(run));
  assert.deepEqual(new Set(first.map(r => r.outcome)), new Set(['pass', 'fail']), first.map(r => r.outputTail).join('\n'));
  const failing = first.find(r => r.outcome === 'fail')!;
  assert.equal((await run(failing.seed)).outcome, 'fail');
});

test('live pytest: strict markers and configured retries load, and cannot hide a failure', { skip: python ? false : 'pytest unavailable' }, async t => {
  const dir = project(t, { 'pytest.ini': '[pytest]\naddopts = --strict-markers --reruns 3 --reruns-delay=1\n',
    'test_once.py': "import pytest\n\ncount = 0\n\n@pytest.mark.flaky(reruns=3)\ndef test_second_try():\n    global count\n    count += 1\n    assert count == 2\n" });
  const [row] = await runFile({ file: 'test_once.py', seed: 1, timeoutMs: 30_000, target: true, worktree: dir, framework: 'pytest' });
  assert.equal(row!.outcome, 'fail', row!.outputTail);
  assert.match(row!.outputTail, /assert 1 == 2/);
});

test('live pytest: a test that prints more than the limit still gets its result', { skip: python ? false : 'pytest unavailable' }, async t => {
  const dir = project(t, { 'pytest.ini': '[pytest]\naddopts = -s\n', 'test_noisy.py': "def test_noisy():\n    for _ in range(400):\n        print('x' * 1000)\n" });
  const [row] = await runFile({ file: 'test_noisy.py', seed: 1, timeoutMs: 30_000, target: true, worktree: dir, framework: 'pytest', maxOutputBytes: 100_000 });
  assert.equal(row!.outcome, 'pass', row!.outputTail);
});

// Real runners are not dependencies of this project. Point these at any install to run them.
for (const [framework, variable] of [['vitest', 'FLAKELEDGER_TEST_VITEST'], ['jest', 'FLAKELEDGER_TEST_JEST']] as const) {
  const modules = process.env[variable];
  test(`live ${framework}: seeded outcomes repeat and configured retries cannot hide a failure`, { skip: modules ? false : `${variable} is not set` }, async t => {
    const head = framework === 'vitest' ? "import { test, expect } from 'vitest';\n" : '';
    const dir = project(t, { 'package.json': `{"type":"${framework === 'vitest' ? 'module' : 'commonjs'}"}`,
      'seed.test.js': `${head}test('odd seeds fail', () => { expect(Number(process.env.FLAKE_SEED) % 2).toBe(0); });\n`,
      'once.test.js': `${head}let n = 0;\n${framework === 'vitest' ? "test('retry hides me', { retry: 0 }, " : "test('retry hides me', "}() => { expect(++n).toBe(2); });\n` });
    symlinkSync(modules!, join(dir, 'node_modules'), 'junction');
    const run = async (file: string, seed: number) => (await runFile({ file, seed, timeoutMs: 60_000, target: true, worktree: dir, framework }))[0]!;
    const rows = [await run('seed.test.js', 1), await run('seed.test.js', 2), await run('seed.test.js', 1), await run('once.test.js', 1)];
    assert.deepEqual(rows.map(r => r.outcome), ['fail', 'pass', 'fail', 'fail'], rows.map(r => r.outputTail).join('\n'));
  });
}

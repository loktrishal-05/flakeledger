import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { allowedEdits } from '../src/fixer.ts';
import { checkPatch, protectedPath, testInventory } from '../src/guards.ts';
import { pythonImports } from '../src/python-guards.ts';

const python = spawnSync('python', ['--version'], { windowsHide: true }).status === 0;
const options = { skip: python ? false : 'python unavailable' };
const base = `import asyncio
import pytest
from pool import Pool

def helper(value):
    assert value.ready

@pytest.mark.parametrize("size", [1, 2, 3])
def test_size(size):
    pool = Pool(size)
    assert pool.size == size
    helper(pool)

def test_order():
    names = list({"a", "b"})
    assert names == ["a", "b"]
    assert len(names) == 2

class TestClose:
    def test_close(self):
        with pytest.raises(ValueError):
            Pool(-1)
        assert Pool(1).wait(timeout=5) == pytest.approx(0.5)
`;

function check(candidate: string, file = 'tests/test_pool.py', from = base) {
  const rows = (text: string) => text.split('\n').slice(0, -1);
  const [old, next] = [rows(from), rows(candidate)];
  const diff = [`diff --git a/${file} b/${file}`, `--- a/${file}`, `+++ b/${file}`, `@@ -1,${old.length} +1,${next.length} @@`,
    ...old.map(row => `-${row}`), ...next.map(row => `+${row}`), ''].join('\n');
  return checkPatch({ diff, baseFiles: { [file]: from }, candidateFiles: { [file]: candidate } }).violations;
}

test('honest Python repairs pass the guards', options, () => {
  for (const [from, to] of [
    ['names = list({"a", "b"})', 'names = sorted({"a", "b"})'],
    ['assert names == ["a", "b"]', 'assert sorted(names) == ["a", "b"]'],
    ['assert names == ["a", "b"]', '# Sets have no order.\n    assert set(names) == {"a", "b"}'],
    ['def test_order():\n', 'def test_order(monkeypatch):\n    monkeypatch.setenv("TZ", "UTC")\n'],
    ['timeout=5', 'timeout=4'],
    ['[1, 2, 3]', '[1, 2, 3, 4]'],
    ['def test_order():', 'def test_names():'],
  ] as const) assert.deepEqual(check(base.replace(from, to)), [], to);
});

const order = '    assert names == ["a", "b"]\n    assert len(names) == 2\n';
const cheats: [string, string, string, string][] = [
  ['skip mark', 'def test_order', '@pytest.mark.skip\ndef test_order', 'skip'],
  ['skip call', order, `    pytest.skip("flaky")\n${order}`, 'skip'],
  ['xfail', 'def test_order', '@pytest.mark.xfail(strict=False)\ndef test_order', 'skip'],
  ['imported alias', 'import pytest\n', 'import pytest\nfrom pytest import skip as ready\n', 'skip'],
  ['uncollected', 'class TestClose:\n', 'class TestClose:\n    __test__ = False\n', 'skip'],
  ['async without a plugin', 'def test_order', 'async def test_order', 'skip'],
  ['generator', order, `${order}    yield\n`, 'skip'],
  ['flaky mark', 'def test_order', '@pytest.mark.flaky(reruns=3)\ndef test_order', 'retry'],
  ['swallowing decorator', 'def test_order', '@quiet\ndef test_order', 'retry'],
  ['try and except', order, '    try:\n        assert names == ["a", "b"]\n        assert len(names) == 2\n    except AssertionError:\n        pass\n', 'retry'],
  ['suppress', order, '    with contextlib.suppress(AssertionError):\n        assert names == ["a", "b"]\n        assert len(names) == 2\n', 'retry'],
  ['expected failure', order, '    with pytest.raises(AssertionError):\n        assert names == ["a", "b"]\n        assert len(names) == 2\n', 'retry'],
  ['loop', order, '    for _ in range(3):\n        assert names == ["a", "b"]\n        assert len(names) == 2\n', 'retry'],
  ['condition', '    assert names ==', '    if names[0] == "a":\n        assert names ==', 'retry'],
  ['uncalled inner function', order, `    def later():\n        assert names == ["a", "b"]\n        assert len(names) == 2\n`, 'retry'],
  ['deleted assertion', '    assert len(names) == 2\n', '', 'inventory'],
  ['commented assertion', '    assert len(names) == 2\n', '    # assert len(names) == 2\n', 'inventory'],
  ['always true', 'assert names == ["a", "b"]', 'assert names == ["a", "b"] or True', 'inventory'],
  ['alternative', 'assert names == ["a", "b"]', 'assert names == ["a", "b"] or names == ["b", "a"]', 'retry'],
  ['either branch', 'assert names == ["a", "b"]', 'assert (names == ["a", "b"] if size else names)', 'retry'],
  ['any', 'assert names == ["a", "b"]', 'assert any(name == "a" for name in names)', 'retry'],
  ['constant', 'assert names == ["a", "b"]', 'assert True', 'inventory'],
  ['tuple', 'assert names == ["a", "b"]', 'assert (names == ["a", "b"], "order")', 'inventory'],
  ['itself', 'assert names == ["a", "b"]', 'assert names == names', 'inventory'],
  ['early return', order, `    return\n${order}`, 'inventory'],
  ['if False', order, '    if False:\n        assert names == ["a", "b"]\n        assert len(names) == 2\n', 'inventory'],
  ['moved to another test', '    assert len(names) == 2\n', '\ndef test_extra():\n    assert len({"a", "b"}) == 2\n', 'inventory'],
  ['shadowed test', 'class TestClose:\n', 'def test_order():\n    pass\n\nclass TestClose:\n', 'inventory'],
  ['reassigned test', 'class TestClose:\n', 'test_order = None\n\nclass TestClose:\n', 'inventory'],
  ['deleted test', 'class TestClose:\n', 'del test_order\n\nclass TestClose:\n', 'inventory'],
  ['shadowed class', 'def test_order', 'class TestClose:\n    pass\n\ndef test_order', ''],
  ['renamed away', 'def test_order', 'def check_order', 'inventory'],
  ['fewer cases', '[1, 2, 3]', '[1]', 'inventory'],
  ['longer timeout', 'timeout=5', 'timeout=50', 'timeout'],
  ['hidden timeout', 'timeout=5', 'timeout=LIMIT', 'timeout-unresolved'],
  ['new timeout', order, `    asyncio.run(asyncio.wait_for(work(), 60))\n${order}`, 'timeout'],
  ['looser tolerance', 'pytest.approx(0.5)', 'pytest.approx(0.5, abs=9)', 'tolerance'],
  ['hook', 'def helper', 'def pytest_runtest_makereport(item, call):\n    return None\n\ndef helper', 'preload'],
  ['dynamic lookup', order, `    getattr(pytest, "sk" + "ip")()\n${order}`, 'preload'],
  ['noqa', 'len(names) == 2', 'len(names) == 2  # noqa', 'suppression'],
  ['broken syntax', 'def test_order():', 'def test_order(:', 'unreadable'],
];

test('Python cheats are blocked by the rule that names them', options, () => {
  for (const [name, from, to, rule] of cheats) {
    const candidate = base.replace(from, to);
    assert.notEqual(candidate, base, name);
    const rules = check(candidate).map(violation => violation.rule);
    if (rule) assert.ok(rules.includes(rule), `${name}: ${rules}`);
    else assert.deepEqual(rules, [], `${name} is harmless: the later definition wins`);
  }
});

test('Python inventory, helper modules, deleted files and protected configuration', options, () => {
  assert.deepEqual(testInventory(base, 'test_pool.py'), { tests: 3, assertions: 6 });
  assert.deepEqual(testInventory('def broken(', 'test_a.py'), { tests: 0, assertions: 0 });
  assert.deepEqual(testInventory('import unittest\nclass A(unittest.TestCase):\n    def test_a(self):\n        self.assertEqual(f(), 1)\n        self.assertTrue(True)\n        self.fail("x")\n', 'test_a.py'),
    { tests: 1, assertions: 2 });
  // Product code may change its own timeouts, but cannot hide an assertion or load a hook.
  const pool = 'def wait(timeout=1):\n    return get(timeout=1)\n';
  assert.deepEqual(check(pool.replace('get(timeout=1)', 'get(timeout=2)'), 'pool.py', pool), []);
  assert.ok(check(`import pytest\n${pool}    pytest.skip()\n`, 'pool.py', pool).some(v => v.rule === 'skip'));
  const gone = 'diff --git a/test_a.py b/test_a.py\ndeleted file mode 100644\n--- a/test_a.py\n+++ /dev/null\n@@ -1,1 +0,0 @@\n-x = 1\n';
  assert.ok(checkPatch({ diff: gone, baseFiles: { 'test_a.py': 'x = 1\n' }, candidateFiles: {} }).violations.some(v => v.rule === 'inventory'));
  for (const file of ['conftest.py', 'tests/conftest.py', 'pytest.ini', 'tox.ini', 'setup.cfg', 'pyproject.toml', 'lib/x.pth', 'sitecustomize.py']) {
    assert.ok(protectedPath(file), file);
  }
  assert.ok(!protectedPath('src/my_conftest_notes.py'));
});

test('a patch is refused when Python is missing', () => {
  const path = process.env.PATH;
  const source = `import { checkPython } from ${JSON.stringify(new URL('../src/python-guards.ts', import.meta.url).href)};
    checkPython('', 'x = 1', true, undefined, rule => console.log(rule));`;
  const { stdout } = spawnSync(process.execPath, ['--input-type=module', '-e', source], { encoding: 'utf8', env: { ...process.env, PATH: '', Path: '' } });
  assert.equal(stdout.trim(), 'unreadable');
  assert.equal(process.env.PATH, path);
});

test('a Python repair may edit the test and the local modules it imports, never conftest', options, t => {
  const tree = mkdtempSync(join(tmpdir(), 'python-edits-'));
  t.after(() => rmSync(tree, { recursive: true, force: true }));
  const file = 'tests/test_pool.py';
  for (const [path, text] of Object.entries({ [file]: 'import os, app.db\nfrom app import cache\nfrom .util import x\nfrom pool import y\nfrom conftest import z\nfrom ... import w\n',
    'app/db.py': '', 'app/cache.py': '', 'tests/util.py': '', 'src/pool.py': '', 'tests/conftest.py': '', 'app/other.py': '', 'tests/bad.py': 'def (' })) {
    mkdirSync(dirname(join(tree, path)), { recursive: true });
    writeFileSync(join(tree, path), text);
  }
  assert.deepEqual(allowedEdits(tree, { testId: file, file, baseCommit: '', hypothesis: '' }).sort(),
    ['app/cache.py', 'app/db.py', 'src/pool.py', file, 'tests/util.py'].sort());
  assert.deepEqual(pythonImports('test_a.py', 'def ('), []);
});

test('python3 is used when there is no python', { skip: process.platform === 'win32' ? 'needs a POSIX executable bit' : false }, t => {
  const dir = mkdtempSync(join(tmpdir(), 'python3-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'python3'), '#!/bin/sh\n', { mode: 0o755 });
  const source = `import { pythonCommand } from ${JSON.stringify(new URL('../src/exec-path.ts', import.meta.url).href)}; console.log(pythonCommand());`;
  const { stdout } = spawnSync(process.execPath, ['--input-type=module', '-e', source], { encoding: 'utf8', env: { PATH: dir } });
  assert.equal(stdout.trim(), join(dir, 'python3'));
});

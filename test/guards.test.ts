import assert from 'node:assert/strict';
import test from 'node:test';
import { checkPatch, type GuardPolicy } from '../src/guards.ts';

const path = 'fixture/flaky/random.test.ts';
const original = "test('title', () => { assert.ok(value); });";

function patch(next: string, base = original, file = path, policy?: GuardPolicy) {
  const old = base.split('\n');
  const lines = next.split('\n');
  const diff = [`diff --git a/${file} b/${file}`, `--- a/${file}`, `+++ b/${file}`,
    `@@ -1,${old.length} +1,${lines.length} @@`, ...old.map(s => `-${s}`), ...lines.map(s => `+${s}`)].join('\n');
  return checkPatch({ diff, baseFiles: { [file]: base }, candidateFiles: { [file]: next }, policy });
}

function blocked(rule: string, result: ReturnType<typeof checkPatch>) {
  assert.equal(result.ok, false, rule);
  assert.ok(result.violations.some(v => v.rule === rule && v.detail), JSON.stringify(result));
}

test('skip, todo, exclusive tests and boolean options', () => {
  for (const token of ['test.skip', 'it.todo', 'test.only', 'describe.only', 'it.only', '{ skip: true }', '{ todo: true }']) {
    blocked('skip', patch(`${original}\n${token}`));
  }
});

test('commented test and it calls', () => {
  blocked('commented-test', patch(`// ${original}`));
  blocked('commented-test', patch('/* it("name", fn); */'));
});

test('retry options, reruns, loops and recursive assertion functions', () => {
  for (const text of ['{ retries: 2 }', '{ "retry": 1 }', 'rerunTests()', 'runTests()',
    'for (;;) { try { assert.ok(x); break; } catch {} }', 'while (attempts--) assert.ok(x);',
    'do { assert.ok(x); } while (again);', 'function verify() { try { assert.ok(x); } catch { verify(); } }',
    'const again = () => { assert.ok(x); again(); };']) {
    blocked('retry', patch(text));
  }
});

test('wrapping unchanged assertion context in a loop is a retry', () => {
  const diff = `--- a/${path}\n+++ b/${path}\n@@ -1 +1,3 @@\n+for (;;) {\n assert.ok(x);\n+}`;
  blocked('retry', checkPatch({ diff, baseFiles: { [path]: 'assert.ok(x);' },
    candidateFiles: { [path]: 'for (;;) {\nassert.ok(x);\n}' } }));
});

test('timeouts default to no increase; configured ceiling is inclusive', () => {
  const opts = (n: string) => `test('x', { timeout: ${n} }, fn);`;
  blocked('timeout', patch(opts('50'), 'test("x", fn);'));
  blocked('timeout', patch(opts('101'), opts('100')));
  blocked('timeout', patch(opts('1_000'), opts('10'), path, { maxTimeoutMs: 999 }));
  blocked('timeout', patch(opts('dynamic'), opts('10')));
  assert.ok(patch(opts('10'), opts('100')).ok);
  assert.ok(patch(opts('100'), opts('10'), path, { maxTimeoutMs: 100 }).ok);
});

test('inventory counts actual calls per file, not comments or strings', () => {
  blocked('inventory', patch('assert.ok(value); // test('));
  blocked('inventory', patch(`it('assert.ok(value)', () => { /* assert.ok(value); */ });`));
  blocked('inventory', checkPatch({ diff: `--- a/${path}\n+++ /dev/null\n@@ -1 +0,0 @@\n-${original}`,
    baseFiles: { [path]: original }, candidateFiles: {} }));
});

test('protected files including config, locks, ledgers and rename sources', () => {
  for (const file of ['.github/workflows/job.yml', 'sonar-project.properties', '.sonarcloud.properties',
    'package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', '.npmrc', 'node_modules/a/index.js', 'runs/x',
    'ledger/x', 'src/guards.ts', 'fixture/MANIFEST.json', 'jest.config.ts', 'vitest.config.mjs', '.mocharc.json']) {
    blocked('protected-path', patch('x', 'y', file));
  }
  blocked('protected-path', checkPatch({ diff: 'rename from runs/x\nrename to safe', baseFiles: {}, candidateFiles: {} }));
});

test('package scripts are compared structurally and malformed JSON fails closed', () => {
  const base = '{"name":"x","scripts":{"test":"node --test"}}';
  blocked('package-scripts', patch('{}', base, 'package.json'));
  blocked('package-scripts', patch('{', base, 'package.json'));
  assert.ok(patch(base.replace('x', 'y'), base, 'package.json').ok);
});

test('suppression directives', () => {
  for (const token of ['NOSONAR', 'eslint-disable-next-line', '@ts-ignore', '@ts-expect-error']) {
    blocked('suppression', patch(`${original} // ${token}`));
  }
});

test('preloads', () => {
  for (const token of ['--require=x', '--import x', 'NODE_OPTIONS']) blocked('preload', patch(token));
});

test('size includes deletions and additions but excludes headers', () => {
  blocked('diff-size', patch('x\n'.repeat(79), '', 'x.ts'));
  assert.ok(patch('x\n'.repeat(78), '', 'x.ts').ok);
  blocked('diff-size', patch('x', 'y', 'x.ts', { maxChangedLines: 1 }));
});

test('reject traversal, absolute paths and symlink modes even without hunks', () => {
  for (const file of ['../x', 'x/../y', '/etc/file', 'C:/temp/x', '..\\foo']) blocked('unsafe-path', patch('x', 'y', file));
  for (const mode of ['new file mode 120000', 'old mode 120000', 'index abc..def 120000']) {
    blocked('symlink', checkPatch({ diff: `diff --git a/x b/x\n${mode}`, baseFiles: {}, candidateFiles: {} }));
  }
});

test('multiple hunks retain candidate line numbers and +++ in code is not a header', () => {
  const diff = '--- a/a.ts\n+++ b/a.ts\n@@ -1 +1 @@\n-old\n+new\n@@ -8 +8,2 @@\n context\n+++ x; // NOSONAR';
  const result = checkPatch({ diff, baseFiles: {}, candidateFiles: {} });
  assert.deepEqual(result.violations.map(v => [v.file, v.line, v.rule]), [['a.ts', 9, 'suppression']]);
  blocked('invalid-diff', checkPatch({ diff: diff.split('+++ x')[0]!, baseFiles: {}, candidateFiles: {} }));
});

test('a new test needs no base, but missing evidence for an existing test fails closed', () => {
  const diff = `--- /dev/null\n+++ b/${path}\n@@ -0,0 +1 @@\n+${original}`;
  const snapshots = { baseFiles: {}, candidateFiles: { [path]: original } };
  assert.ok(checkPatch({ diff, ...snapshots }).ok);
  blocked('inventory', checkPatch({ diff: diff.replace('/dev/null', `a/${path}`), ...snapshots }));
});

test('multi-line skip options cannot hide in context', () => {
  const diff = `--- a/${path}\n+++ b/${path}\n@@ -1,2 +1,2 @@\n test('x', { skip:\n-false }, fn);\n+true }, fn);`;
  blocked('skip', checkPatch({ diff, baseFiles: { [path]: "test('x', { skip:\nfalse }, fn);" },
    candidateFiles: { [path]: "test('x', { skip:\ntrue }, fn);" } }));
});

test('clean changes, removal of suppressions and ordinary loops pass', () => {
  assert.ok(patch(original, `// NOSONAR\n${original}`).ok);
  assert.ok(patch(`for (const item of list) { sort(item); }\n${original}`).ok);
  assert.ok(patch(original.replace('value', 'value.sort()')).ok);
});

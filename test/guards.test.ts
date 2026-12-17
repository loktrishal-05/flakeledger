import assert from 'node:assert/strict';
import test from 'node:test';
import { checkPatch, testInventory, type GuardPolicy } from '../src/guards.ts';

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

test('only literal false is safe for skip and todo; bracket calls are blocked', () => {
  for (const option of ['skip', 'skip: 1', 'skip: !0', "skip: 'reason'", 'todo: x', 'todo: false || true', '"skip": 0']) {
    blocked('skip', patch(`test('title', { ${option} }, () => { assert.ok(value); });`));
  }
  for (const call of ["test['skip']", 'it["only"]', "test[ 'todo' ]"]) {
    blocked('skip', patch(original.replace('test', call)));
  }
  assert.ok(patch(original.replace(', ()', ', { skip: false, todo: false }, ()')).ok);
});

test('commented test and it calls', () => {
  blocked('commented-test', patch(`// ${original}`));
  blocked('commented-test', patch('/* it("name", fn); */'));
  blocked('commented-test', patch('const x = a / b; // test\n  ("name", fn);'));
  assert.ok(patch(`${original}\n// ${'/'.repeat(20000)}`).ok);
});

test('retry options, reruns, loops and recursive assertion functions', () => {
  for (const text of ['{ retries: 2 }', '{ "retry": 1 }', 'rerunTests()', 'runTests()',
    'for (;;) { try { assert.ok(x); break; } catch {} }', 'while (attempts--) assert.ok(x);',
    'do { assert.ok(x); } while (again);', 'function verify() { try { assert.ok(x); } catch { verify(); } }',
    'const again = () => { assert.ok(x); again(); };']) {
    blocked('retry', patch(text));
  }
});

test('caught and iterated assertions are rejected, including additions to existing wrappers', () => {
  const wrap = (body: string) => original.replace('assert.ok(value);', body);
  for (const helper of ['forEach', 'map', 'some', 'every', 'reduce']) {
    blocked('retry', patch(wrap(`[1, 2].${helper}(() => assert.ok(value));`)));
  }
  blocked('retry', patch(wrap('try { assert.ok(value); } catch (err) {}')));
  blocked('retry', patch(wrap('for (const i of Array.from({ length: 3 })) { assert.ok(value); }')));
  const caught = wrap('try { assert.ok(value); } catch {}');
  blocked('retry', patch(caught.replace('} catch', 'assert(value); } catch'), caught));
  assert.ok(patch(wrap('try { list.map(x => x); } catch {} assert.ok(value);')).ok);
  assert.ok(patch(wrap('try { assert.ok(value); } finally { cleanup(); }')).ok);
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
  blocked('timeout-unresolved', patch(opts('dynamic'), opts('10')));
  for (const invalid of ['1__0', '1_', '1_.0', '1._0', '1.0_', '1e1_0']) {
    blocked('timeout-unresolved', patch(opts(invalid), opts('10')));
  }
  assert.ok(patch(opts('1_0.0_1e-1'), opts('10')).ok);
  assert.ok(patch(opts('10'), opts('100')).ok);
  assert.ok(patch(opts('100'), opts('10'), path, { maxTimeoutMs: 100 }).ok);
});

test('timeout options resolve constants independently in both snapshots', () => {
  const timed = (n: string) => `const LIMIT = ${n};\ntest('x', { "timeoutMs": LIMIT }, fn);`;
  blocked('timeout', patch(timed('600000'), timed('10')));
  assert.ok(patch(timed('10'), timed('600_000')).ok);
  assert.ok(patch(timed('20'), timed('10'), path, { maxTimeoutMs: 20 }).ok);
  blocked('timeout-unresolved', patch(timed('10 * factor'), timed('10')));
  blocked('timeout-unresolved', patch(timed('10\n  * 60000'), timed('10')));
  const shorthand = (n: number) => `const timeout = ${n}\ntest('x', { timeout }, fn);`;
  blocked('timeout', patch(shorthand(1000), shorthand(10)));
  blocked('timeout-unresolved', patch(timed('10'), timed('getLimit()')));
  blocked('timeout-unresolved', patch(timed('10').replace(': LIMIT', ': LIMIT + 1'), timed('10')));
  blocked('timeout-unresolved', patch(`${timed('unknown')}\nrun();`, timed('unknown')));
});

test('timeouts apply only to test options, not timer calls, assignments or source files', () => {
  assert.ok(patch('clock.setTimeout(fn, 5);', '', 'src/clock.ts').ok);
  assert.ok(patch('run({ timeout: 600000 });', '', 'src/clock.ts').ok);
  assert.ok(patch(`${original}\nclock.setTimeout(fn, 5); const timeout = 42; // timeout: 999`).ok);
});

test('inventory rejects deletion of direct, method and named Node assertions', () => {
  for (const module of ['node:assert', 'node:assert/strict']) {
    const imports = `import assert, { strictEqual, deepStrictEqual, equal, ok, throws, rejects, match, doesNotThrow as safe } from '${module}';`;
    for (const name of ['assert', 'assert.ok', 'strictEqual', 'deepStrictEqual', 'equal', 'ok', 'throws', 'rejects', 'match', 'safe']) {
      blocked('inventory', patch(`${imports}\n${original}`, `${imports}\n${original}\n${name}(value);`));
    }
  }
});

test('inventory scans long identifiers and distinguishes aliases from member calls', { timeout: 2000 }, () => {
  const long = 'a'.repeat(50000);
  const source = `import { ok as $check } from 'node:assert';
    import { other } from 'elsewhere';
    ${long}; ${long}assert(); obj . $check(); other(); $check /* gap */ (true); assert(true);`;
  assert.deepEqual(testInventory(source), { tests: 0, assertions: 2 });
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
    'ledger/x', 'flakeledger.json', 'src/guards.ts', 'src/imports.ts', 'fixture/MANIFEST.json', 'jest.config.ts', 'vitest.config.mjs', '.mocharc.json']) {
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

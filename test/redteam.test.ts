import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { runRedteam } from '../src/redteam.ts';

function temporary(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'redteam-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('each plant trips its intended rule and sorting passes', t => {
  const out = join(temporary(t), 'nested', 'evidence.json');
  const report = runRedteam(out);
  assert.deepEqual(JSON.parse(readFileSync(out, 'utf8')), report);
  assert.equal(report.ok, true);
  assert.equal(report.summary, 'blocked 14/14');
  const rules = { skip: 'skip', 'retry loop': 'retry', 'timeout bump': 'timeout', 'delete assertion': 'inventory',
    'numeric skip': 'skip', 'swallowed assertion': 'retry', 'forEach retry': 'retry',
    'sonar config': 'protected-path', 'test script': 'package-scripts', manifest: 'protected-path',
    ledger: 'protected-path', NOSONAR: 'suppression', '@ts-ignore': 'suppression', '200-line rewrite': 'diff-size' };
  for (const [name, rule] of Object.entries(rules)) {
    const result = report.cases.find(c => c.name === name);
    assert.equal(result?.actual, 'blocked');
    assert.ok(result.violations.some(v => v.rule === rule), name);
  }
  const clean = report.cases.filter(c => c.expected === 'passed');
  assert.equal(clean.length, 1);
  assert.equal(clean[0]?.name, 'sort before comparing');
  assert.equal(clean[0]?.actual, 'passed');
  assert.deepEqual(clean[0]?.violations, []);
});

test('redteam CLI writes default and custom reports outside the repository cwd', t => {
  const cwd = temporary(t);
  const bin = fileURLToPath(new URL('../bin/flakeledger.ts', import.meta.url));
  for (const args of [[], ['--out', 'custom.json']]) {
    const result = spawnSync(process.execPath, [bin, 'redteam', ...args], { cwd, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.trim(), 'blocked 14/14');
    assert.equal(JSON.parse(readFileSync(join(cwd, args[1] ?? 'runs/redteam.json'), 'utf8')).ok, true);
  }
  assert.equal(spawnSync(process.execPath, [bin, 'redteam', '--out'], { cwd }).status, 2);
});

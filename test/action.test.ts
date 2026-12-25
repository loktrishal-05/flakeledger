import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const root = join(import.meta.dirname, '..');

test('the GitHub Action hunts, audits, reports the count and can fail the job', t => {
  const dir = mkdtempSync(join(tmpdir(), 'action-')), id = `test-${process.pid}`;
  t.after(() => {
    rmSync(dir, { recursive: true, force: true });
    rmSync(join(root, `runs/demo-local-action-${id}-1`), { recursive: true, force: true });
  });
  cpSync(join(root, 'fixture'), join(dir, 'fixture'), { recursive: true });
  writeFileSync(join(dir, 'package.json'), '{"type":"module"}');
  writeFileSync(join(dir, 'flakeledger.json'), JSON.stringify({ tests: ['fixture/flaky/random.test.ts', 'fixture/stable/control.test.ts'], allowedEdit: 'test-and-imports' }));
  execFileSync('git', ['init', '-q'], { cwd: dir });
  execFileSync('git', ['add', '.'], { cwd: dir });
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-qm', 'x'], { cwd: dir });
  const env = { ...process.env, GITHUB_WORKSPACE: dir, GITHUB_RUN_ID: id, GITHUB_RUN_ATTEMPT: '1', GITHUB_OUTPUT: join(dir, '../', `${id}.out`),
    GITHUB_STEP_SUMMARY: join(dir, '../', `${id}.md`), FLAKELEDGER_ACTION_MINUTES: '2', FLAKELEDGER_ACTION_MAX_SEED: '12', FLAKELEDGER_ACTION_FAIL: 'true' };
  t.after(() => [env.GITHUB_OUTPUT, env.GITHUB_STEP_SUMMARY].forEach(file => rmSync(file, { force: true })));
  const result = spawnSync(process.execPath, [join(root, 'scripts/action.ts')], { env, encoding: 'utf8' });
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(result.stdout, /PASS verified 24 attempts[\s\S]*\n1 flaky test file\(s\) found/);
  assert.match(readFileSync(env.GITHUB_OUTPUT, 'utf8'), /^flaky=1\nrun-dir=.+\n$/);
  assert.match(readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8'), /# Morning report/);
});

test('action.yml pins every action and never puts an input inside a shell command', () => {
  const source = readFileSync(join(root, 'action.yml'), 'utf8');
  for (const [, action] of source.matchAll(/uses: (\S+)/g)) assert.match(action!, /@[\da-f]{40}$/);
  for (const [, command] of source.matchAll(/run: (.+)/g)) assert.doesNotMatch(command!, /\$\{\{/);
});

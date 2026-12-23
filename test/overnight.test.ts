import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import test from 'node:test';

const windows = process.platform === 'win32';

test('a supervisor resumes an early yield and stops once the seed cap is reached', t => {
  const root = mkdtempSync(join(tmpdir(), 'overnight-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const scripts = join(root, 'scripts');
  mkdirSync(scripts);
  mkdirSync(join(root, 'bin'));
  const script = join(scripts, windows ? 'overnight.ps1' : 'overnight.sh');
  cpSync(join(import.meta.dirname, '..', 'scripts', windows ? 'overnight.ps1' : 'overnight.sh'), script);
  // The first shift yields early, the second reaches the cap. A third call means the supervisor looped, so stop it.
  writeFileSync(join(root, 'bin/flakeledger.ts'), `
    import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
    const calls = existsSync('calls') ? readFileSync('calls', 'utf8').trim().split('\\n').length : 0;
    if (calls === 2) writeFileSync('STOP', '');
    mkdirSync('runs/cap', { recursive: true });
    appendFileSync('runs/cap/events.jsonl', JSON.stringify({ action: 'shift_finished', capReached: calls > 0 }) + '\\n');
    appendFileSync('calls', process.argv.slice(2).join(' ') + '\\n');`);
  if (!windows) chmodSync(script, 0o755);
  const env = { ...process.env, PATH: `${join(process.execPath, '..')}${delimiter}${process.env.PATH}` };
  const result = windows
    ? spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, '-RunId', 'cap', '-Minutes', '1', '-MaxSeed', '3'], { env, encoding: 'utf8', timeout: 45_000 })
    : spawnSync('sh', [script, 'cap', '1', '--max-seed', '3'], { env, encoding: 'utf8', timeout: 45_000 });
  assert.equal(result.status, 0, result.stderr);
  assert.ok(existsSync(join(root, 'calls')), result.stdout);
  const calls = readFileSync(join(root, 'calls'), 'utf8').trim().split('\n');
  assert.equal(calls.length, 2, calls.join('; '));
  assert.match(calls[0]!, /^run --run-dir runs\/cap .*--max-seed 3/);
  assert.match(calls[1]!, /^resume --run-dir runs\/cap .*--max-seed 3/);
});

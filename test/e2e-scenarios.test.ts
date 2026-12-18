import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import test from 'node:test';
import { resolveExecutable } from '../src/exec-path.ts';

test('offline CLI scenarios pass without Docker', () => {
  const script = join(import.meta.dirname, '../scripts/e2e/scenarios.ts');
  const output = execFileSync(resolveExecutable(process.execPath), [script], {
    encoding: 'utf8', timeout: 480000, windowsHide: true,
  });
  assert.equal(output.split('\n').filter(line => line.startsWith('PASS ')).length, 9, output);
});

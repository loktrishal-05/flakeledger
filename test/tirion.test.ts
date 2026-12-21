import assert from 'node:assert/strict';
import test from 'node:test';
import { agentEnvironment, runTirion } from '../src/omega/tirion.ts';

test('Tirion forwards opted-in stdin byte for byte and otherwise sends EOF', async () => {
  const args = ['-e', `process.stdout.write(require('node:fs').readFileSync(0).toString('hex'))`];
  const bytes = Buffer.from([0, 255, 13, 10, 65]);
  const result = await runTirion(process.execPath, args, process.cwd(), 5000, undefined, undefined, bytes);
  assert.equal(result.exitCode, 0);
  assert.equal(result.stdout, bytes.toString('hex'));
  const normal = await runTirion(process.execPath, args, process.cwd(), 5000);
  assert.equal(normal.exitCode, 0);
  assert.equal(normal.stdout, '');
});

test('Codex receives SYSTEMDRIVE but normal fixer shifts do not', () => {
  const source = { SYSTEMDRIVE: 'C:' };
  assert.equal(agentEnvironment('codex', source).SYSTEMDRIVE, 'C:');
  assert.equal(agentEnvironment('fixer', source).SYSTEMDRIVE, undefined);
});

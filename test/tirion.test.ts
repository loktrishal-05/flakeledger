import assert from 'node:assert/strict';
import test from 'node:test';
import { agentEnvironment } from '../src/omega/tirion.ts';

test('Codex receives SYSTEMDRIVE but normal fixer shifts do not', () => {
  const source = { SYSTEMDRIVE: 'C:' };
  assert.equal(agentEnvironment('codex', source).SYSTEMDRIVE, 'C:');
  assert.equal(agentEnvironment('fixer', source).SYSTEMDRIVE, undefined);
});

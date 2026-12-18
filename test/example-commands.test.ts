import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { isAbsolute, win32 } from 'node:path';
import test from 'node:test';
import { expandCommand, loadCommands } from '../src/agent/commands.ts';

const examples = [
  ['review', '$ARGUMENTS', 'git diff'],
  ['test-flaky', '$1'],
  ['explain', '$ARGUMENTS'],
  ['commit-msg', undefined, 'git diff --staged'],
  ['todo'],
] as const;

test('example commands load and expand without running Git', async t => {
  const commands = await loadCommands({ cwd: process.cwd(), configDir: 'examples', config: {} });
  for (const [name, placeholder, shell] of examples) {
    await t.test(name, async () => {
      const command = commands.find(item => item.name === name);
      assert.ok(command);
      assert.equal(command.source, 'global');
      assert.ok(command.description.trim());
      assert.equal(command.agent, name === 'explain' ? 'plan' : undefined);
      assert.deepEqual(command.needsShell, shell ? [shell] : []);
      assert.ok(command.path);
      const body = await readFile(command.path, 'utf8');
      for (const word of body.split(/[\s"'\x60(=]+/)) {
        assert.ok(!isAbsolute(word) && !win32.isAbsolute(word), 'Use relative paths');
      }
      assert.doesNotMatch(body, /(?:api[_-]?key|token|secret)\s*[:=]|(?:sk-|gsk_|AIza|ghp_)\S+|[A-Za-z0-9_-]{32}/i);
      const { prompt } = await expandCommand(command, 'first second', { runShell: () => 'sample diff' });
      if (placeholder) {
        assert.ok(command.template.includes(placeholder));
        assert.ok(prompt.includes(placeholder === '$1' ? 'first' : 'first second'));
        assert.ok(!prompt.includes(placeholder));
      }
      if (shell) assert.ok(prompt.includes('sample diff'));
    });
  }
});

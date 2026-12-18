import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { readOnlyTools } from '../src/agent/tools/registry.ts';
import { loadAgents } from '../src/ext/agents.ts';

const expected = new Map([
  ['reviewer', 'subagent'],
  ['explainer', 'subagent'],
  ['test-writer', 'primary'],
  ['minimal-fixer', 'primary'],
]);

test('example agents load with their intended permissions and scopes', async t => {
  const cwd = await mkdtemp(join(tmpdir(), 'flake-example-agents-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const source = join('examples', 'agents');
  const destination = join(cwd, '.flakeledger', 'agents');
  await mkdir(destination, { recursive: true });
  const files = (await readdir(source)).filter(file => file.endsWith('.md') && file !== 'README.md');
  assert.deepEqual(new Set(files), new Set([...expected.keys()].map(name => `${name}.md`)));
  for (const file of files) await copyFile(join(source, file), join(destination, file));

  const agents = await loadAgents({ cwd, configDir: join(cwd, 'global'), config: {}, trusted: true });
  for (const [name, scope] of expected) {
    await t.test(name, () => {
      const agent = agents.find(item => item.id === name);
      assert.ok(agent);
      assert.ok(agent.description.trim());
      assert.ok(agent.prompt);
      assert.ok(agent.prompt.trim());
      assert.equal(agent.scope, scope);
      assert.equal(agent.mode, scope === 'subagent' ? 'plan' : 'build');
      if (scope === 'subagent') {
        assert.ok(Array.isArray(agent.tools));
        assert.deepEqual(agent.tools, readOnlyTools().map(tool => tool.name));
        assert.match(agent.prompt, /Never edit files or request edit permission/);
      }
    });
  }
});

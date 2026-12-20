import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { validateConfig } from '../src/config/schema.ts';
import { redact } from '../src/security/redact.ts';

const directory = new URL('../examples/mcp/', import.meta.url);
const files = readdirSync(directory).filter(name => name.endsWith('.json'));
const remotes = {
  context7: ['https://mcp.context7.com/mcp', 'CONTEXT7_API_KEY'],
  github: ['https://api.githubcopilot.com/mcp/', 'GITHUB_MCP_TOKEN'],
} as const;

test('MCP examples cover exactly the reviewed servers', () => {
  assert.deepEqual(new Set(files),
    new Set(['filesystem.json', 'context7.json', 'github.json']));
});

for (const file of files) {
  test(`${file} is opt-in and grants only the reviewed read access`, () => {
    const raw = readFileSync(new URL(file, directory), 'utf8');
    const data: unknown = JSON.parse(raw);
    assert.ok(redact(raw) === raw && JSON.stringify(redact(data)) === JSON.stringify(data),
      'Possible credential in MCP example');
    const { config, errors } = validateConfig(data, file);
    assert.deepEqual(errors, []);
    assert.deepEqual(Object.keys(config), ['mcp']);
    const name = file.slice(0, -5);
    assert.deepEqual(Object.keys(config.mcp ?? {}), [name]);
    const server = config.mcp?.[name];
    assert.equal(server?.enabled, false);
    if (name === 'filesystem') {
      assert.deepEqual(server, {
        type: 'local', enabled: false, cwd: 'docs',
        command: ['mcp-server-filesystem', '--read-only', '--confine-roots', '.'],
      });
      return;
    }
    assert.ok(name === 'github' || name === 'context7');
    const [url, variable] = remotes[name];
    const headers: Record<string, string> = { Authorization: 'Bearer ${' + variable + '}' };
    if (name === 'github') {
      headers['X-MCP-Readonly'] = 'true';
      headers['X-MCP-Tools'] = 'issue_read,pull_request_read';
    }
    assert.deepEqual(server, { type: 'remote', enabled: false, url, envAllow: [variable], headers });
  });
}

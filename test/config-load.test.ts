import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../src/config/load.ts';
import { resolveExecutable } from '../src/exec-path.ts';

function workspace(t: TestContext) {
  const home = mkdtempSync(join(tmpdir(), 'config-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const root = join(home, 'repo');
  const cwd = join(root, 'nested');
  const global = join(home, 'global');
  for (const dir of [global, home, root, cwd]) mkdirSync(join(dir, '.flakeledger'), { recursive: true });
  writeFileSync(join(root, '.git'), 'worktree');
  function write(dir: string, value: unknown) {
    const file = join(dir === global ? dir : join(dir, '.flakeledger'), 'config.json');
    writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value));
  }
  const env = { FLAKELEDGER_TRUST_PROJECT: '1', FLAKELEDGER_CONFIG_DIR: global };
  const options = { cwd, env, homedir: home };
  function cli(...args: string[]) {
    const bin = fileURLToPath(new URL('../bin/flakeledger.ts', import.meta.url));
    const result = spawnSync(resolveExecutable(process.execPath), [bin, 'config', ...args], { cwd, env, encoding: 'utf8' });
    assert.ifError(result.error);
    return result;
  }
  return { global, home, root, cwd, write, options, cli };
}

test('missing files use defaults; without a git boundary discovery continues above the project', t => {
  const { options, home, root, write } = workspace(t);
  write(home, { theme: 'outside' });
  const result = loadConfig(options);
  assert.deepEqual(result.config, { mode: 'build', motion: 'auto', theme: 'night-shift', defaultAgent: 'build', review: { enabled: false }, compaction: { auto: true }, learning: { enabled: true } });
  assert.deepEqual(result.files, []);
  assert.deepEqual(result.errors, []);
  assert.equal(result.sources.get('compaction.auto'), 'default');
  rmSync(join(root, '.git'));
  assert.equal(loadConfig(options).config.theme, 'outside');
});

test('ordered layers merge objects, replace arrays and concatenate rules and instructions', t => {
  const { options, global, root, cwd, write } = workspace(t);
  const rule = (action: string) => ({ action, tool: 'write' });
  write(global, { theme: 'global', providers: { p: { type: 'scripted', baseUrl: 'base' } },
    lean: { maxNewFiles: 2 }, permissions: [rule('ask')], instructions: ['global'], compaction: { reserveTokens: 5 } });
  write(root, { theme: 'parent', lean: { maxNewFiles: 99 }, instructions: ['root'], permissions: [rule('deny')],
    mcp: { x: { type: 'local', command: ['demo', 'old'], env: { LANG: 'C' }, enabled: true } } });
  write(cwd, { theme: 'child', instructions: ['cwd'], providers: { p: { type: 'scripted', models: { m: { reasoning: true } } } },
    mcp: { x: { type: 'local', command: ['demo', 'new'] } } });
  const { config, files, errors, sources } = loadConfig(options);
  assert.deepEqual(errors, []);
  assert.deepEqual(files, ['~/global/config.json', '~/repo/.flakeledger/config.json', '.flakeledger/config.json']);
  assert.equal(config.theme, 'child');
  assert.deepEqual(config.lean, { maxNewFiles: 2 });
  assert.deepEqual(config.instructions, ['global', 'root', 'cwd']);
  assert.deepEqual(config.permissions, [rule('ask'), rule('deny')]);
  assert.deepEqual(config.compaction, { auto: true, reserveTokens: 5 });
  assert.deepEqual(config.providers?.p, { type: 'scripted', baseUrl: 'base', models: { m: { reasoning: true } } });
  assert.deepEqual(config.mcp?.x, { type: 'local', command: ['demo', 'new'], env: { LANG: 'C' }, enabled: true, envAllow: [] });
  assert.equal(sources.get('providers.p.baseUrl'), 'global:~/global/config.json');
  assert.equal(sources.get('mcp.x.env.LANG'), 'project:~/repo/.flakeledger/config.json');
  assert.equal(sources.get('providers.p.models.m.reasoning'), 'project:.flakeledger/config.json');
  write(cwd, { mcp: { x: { type: 'remote', url: 'https://example.test/mcp' } } });
  const switched = loadConfig(options);
  assert.deepEqual(switched.config.mcp?.x, { type: 'remote', url: 'https://example.test/mcp', enabled: true, envAllow: [] });
  assert.equal(switched.sources.has('mcp.x.env.LANG'), false);
});

test('labels resolve directory aliases and abbreviate files outside both roots', t => {
  const { options, home, root, cwd, global, write } = workspace(t);
  // Simulate an 8.3 alias even on hosts without short names or junction privileges.
  const alias = join(home, 'PROJEC~1');
  const native = realpathSync.native;
  const localFile = join(cwd, '.flakeledger', 'config.json');
  const globalFile = join(global, 'config.json');
  let aliasedFile = false;
  t.mock.method(realpathSync, 'native', (path: string) => {
    if (path === alias) return native(root);
    if (aliasedFile && path === globalFile) return native(localFile);
    return native(path);
  });
  write(global, { theme: 'external' });
  write(root, { motion: 'off' });
  write(cwd, { mode: 'plan' });
  const { files, sources } = loadConfig({ ...options, homedir: alias });
  assert.deepEqual(files, ['…/global/config.json', '~/.flakeledger/config.json', '.flakeledger/config.json']);
  assert.equal(sources.get('theme'), 'global:…/global/config.json');
  aliasedFile = true;
  const throughAlias = loadConfig(options);
  assert.equal(throughAlias.files[0], '.flakeledger/config.json');
});

test('inline config, individual environment variables and flags win in order', t => {
  const { options, cwd, write } = workspace(t);
  write(cwd, { theme: 'project' });
  const inline = { ...options.env, FLAKELEDGER_CONFIG_CONTENT: '{"theme":"inline","instructions":["note"],}' };
  assert.equal(loadConfig({ ...options, env: inline }).config.theme, 'inline');
  const env = { ...inline, FLAKELEDGER_MODEL: 'p/m', FLAKELEDGER_THEME: 'env', FLAKELEDGER_MODE: 'auto', FLAKELEDGER_MOTION: 'off' };
  const result = loadConfig({ ...options, env });
  assert.equal(result.sources.get('model'), 'env:FLAKELEDGER_MODEL');
  assert.equal(result.sources.get('instructions'), 'env:FLAKELEDGER_CONFIG_CONTENT');
  assert.equal(result.config.theme, 'env');
  assert.equal(result.config.mode, 'auto');
  assert.equal(result.config.motion, 'off');
  const flags = { model: 'p/flag', theme: 'flag', mode: 'plan', motion: 'reduced', agent: 'custom' };
  const { config, sources } = loadConfig({ ...options, env, flags });
  assert.equal(config.defaultAgent, 'custom');
  assert.equal(config.model, 'p/flag');
  assert.equal(sources.get('defaultAgent'), 'flag:--agent');
  assert.equal(sources.get('model'), 'flag:--model');
  assert.equal(sources.get('theme'), 'flag:--theme');
});

test('invalid layers are skipped independently and diagnostics do not expose home paths', t => {
  const { global, root, cwd, home, write, options } = workspace(t);
  write(global, '{\n!');
  write(root, { theme: 'ignore', share: true });
  mkdirSync(join(cwd, '.flakeledger', 'config.json'));
  const env = { ...options.env, FLAKELEDGER_MODE: 'bad', FLAKELEDGER_MOTION: 'off', FLAKELEDGER_CONFIG_CONTENT: '[' };
  const { config, errors } = loadConfig({ ...options, env });
  assert.equal(config.theme, 'night-shift');
  assert.equal(config.motion, 'off');
  assert.equal(errors.length, 5);
  assert.ok(errors.every(e => !e.message.includes(home)));
  assert.match(errors[0]!.message, /global:~.*line 2/);
  assert.equal(errors[1]!.path, 'share');
});

test('config CLI shows sorted masked text and structured JSON, returning 1 for bad layers', t => {
  const { cli, global, cwd, write } = workspace(t);
  write(global, { theme: 'day', providers: { p: { type: 'tirion', apiKeyEnv: 'ENV_NAME', headers: { token: 'one', Secret: 'two' } } } });
  write(cwd, { mode: 'plan' });
  const text = cli();
  assert.equal(text.status, 0, text.stderr);
  const lines = text.stdout.trim().split('\n');
  assert.deepEqual(lines, [...lines].sort((a, b) => a.localeCompare(b)));
  assert.match(text.stdout, /mode = plan   \(project:\.flakeledger\/config\.json\)/);
  assert.equal(lines.filter(line => line.includes(' = *** ')).length, 3);
  assert.doesNotMatch(text.stdout, /ENV_NAME|one|two/);
  const json = cli('--json');
  assert.equal(json.status, 0, json.stderr);
  const data = JSON.parse(json.stdout);
  assert.equal(data.config.mode, 'plan');
  assert.equal(data.sources.mode, 'project:.flakeledger/config.json');
  assert.deepEqual(data.errors, []);
  write(cwd, { share: true });
  const bad = cli();
  assert.equal(bad.status, 1);
  assert.match(bad.stdout.trim().split('\n').at(-1)!, /share: .*unknown key/);
  const failed = cli('--json');
  assert.equal(failed.status, 1);
  assert.equal(JSON.parse(failed.stdout).errors[0].path, 'share');
});

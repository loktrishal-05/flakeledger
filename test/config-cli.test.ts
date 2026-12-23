import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { resolveExecutable } from '../src/exec-path.ts';

const bin = fileURLToPath(new URL('../bin/flakeledger.ts', import.meta.url));
const node = resolveExecutable(process.execPath);

function project(t: TestContext) {
  const temp = mkdtempSync(join(tmpdir(), 'config-cli-'));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const root = join(temp, 'project');
  const cwd = join(root, 'sub');
  const global = join(temp, 'global');
  const parent = join(root, '.flakeledger');
  const local = join(cwd, '.flakeledger');
  for (const dir of [global, parent, local, join(root, '.git')]) mkdirSync(dir, { recursive: true });
  const env: NodeJS.ProcessEnv = { FLAKELEDGER_TRUST_PROJECT: '1', FLAKELEDGER_CONFIG_DIR: global, NODE_NO_WARNINGS: '1' };
  function write(dir: string, value: unknown) {
    writeFileSync(join(dir, 'config.json'), typeof value === 'string' ? value : JSON.stringify(value));
  }
  write(local, { theme: 'project' });
  function run(...args: string[]) {
    const child = spawnSync(node, [bin, 'config', ...args], { cwd, env, encoding: 'utf8' });
    assert.ifError(child.error);
    return child;
  }
  function json(...args: string[]) {
    const child = run('--json', ...args);
    assert.equal(child.status, 0, child.stderr || child.stdout);
    return JSON.parse(child.stdout);
  }
  return { run, json, write, env, global, parent, local };
}

test('config text lists sorted leaves and safe source labels', t => {
  const { run, global, write } = project(t);
  write(global, { mode: 'plan' });
  const { status, stdout } = run('--model', 'x/y');
  assert.equal(status, 0);
  const lines = stdout.trim().split('\n');
  const keys = lines.map(line => line.split(' = ')[0]!);
  assert.deepEqual(keys, [...keys].sort((a, b) => a.localeCompare(b)));
  assert.ok(lines.includes('motion = auto   (default)'));
  assert.ok(lines.includes('model = x/y   (flag:--model)'));
  assert.ok(lines.includes('theme = project   (project:.flakeledger/config.json)'));
  assert.match(stdout, /mode = plan   \(global:(?:~|…)\/.*global\/config\.json\)/);
  assert.doesNotMatch(stdout, /~\/\.\.\//);
});

test('config --json returns only resolved config, dotted sources and errors', t => {
  const data = project(t).json();
  assert.deepEqual(Object.keys(data).sort((a, b) => a.localeCompare(b)), ['config', 'errors', 'sources']);
  assert.equal(data.config.theme, 'project');
  assert.equal(data.sources.theme, 'project:.flakeledger/config.json');
  assert.equal(data.sources['compaction.auto'], 'default');
  assert.deepEqual(data.errors, []);
});

test('explicit flags override individual env variables, inline content and files', t => {
  const { env, json } = project(t);
  env.FLAKELEDGER_CONFIG_CONTENT = '{"theme":"inline","defaultAgent":"helper"}';
  assert.equal(json().config.theme, 'inline');
  env.FLAKELEDGER_THEME = 'environment';
  env.FLAKELEDGER_MODEL = 'demo/env';
  env.FLAKELEDGER_MOTION = 'off';
  env.FLAKELEDGER_MODE = 'auto';
  const before = json();
  assert.equal(before.config.theme, 'environment');
  assert.equal(before.sources.theme, 'env:FLAKELEDGER_THEME');
  assert.equal(before.sources.defaultAgent, 'env:FLAKELEDGER_CONFIG_CONTENT');
  const { config, sources } = json('--model', 'x/y', '--theme', 'flag', '--mode', 'plan', '--motion', 'reduced', '--agent', 'custom');
  const expected = { model: 'x/y', theme: 'flag', mode: 'plan', motion: 'reduced', defaultAgent: 'custom' };
  for (const [key, value] of Object.entries(expected)) {
    assert.equal(config[key], value);
    assert.equal(sources[key], `flag:--${key === 'defaultAgent' ? 'agent' : key}`);
  }
});

for (const [flag, allowed] of [['mode', 'plan | build | auto'], ['motion', 'auto | full | reduced | off']] as const) {
  test(`invalid --${flag} is a usage error listing allowed values`, t => {
    const child = project(t).run(`--${flag}`, 'invalid');
    assert.equal(child.status, 2);
    assert.ok(child.stderr.includes(`--${flag}: expected ${allowed}`), child.stderr);
  });
}

test('text and JSON output mask credential headers but keep ordinary ones', t => {
  const { run, global, write } = project(t);
  write(global, { mcp: { demo: { type: 'remote', url: 'https://example.com/mcp', headers: { Cookie: 'session=plain-value', Accept: 'text/plain' } } } });
  for (const args of [[], ['--json']]) {
    const { status, stdout } = run(...args);
    assert.equal(status, 0, stdout);
    assert.doesNotMatch(stdout, /plain-value/);
    assert.match(stdout, /text\/plain/);
  }
});

test('a malformed project file blocks a trusted workspace only', t => {
  const { run, env, local, write } = project(t);
  write(local, '{ broken');
  assert.equal(run().status, 1);
  delete env.FLAKELEDGER_TRUST_PROJECT;
  assert.equal(run().status, 0);
});

test('malformed project file reports its relative name and line with exit 1', t => {
  const { run, write, local } = project(t);
  write(local, '{\n // comment\n "theme": ?\n}');
  const child = run();
  assert.equal(child.status, 1);
  assert.match(child.stdout, /project:\.flakeledger\/config\.json: line 3:/);
});

test('schema errors exit 1 even when a flag supplies a valid override', t => {
  const { run, write, local } = project(t);
  write(local, { mode: 'unknown' });
  const child = run('--json', '--mode', 'auto');
  assert.equal(child.status, 1);
  const data = JSON.parse(child.stdout);
  assert.equal(data.errors[0].path, 'mode');
  assert.equal(data.config.mode, 'auto');
});

test('text output masks sensitive header values but shows ordinary ones', t => {
  const { run, write, local } = project(t);
  write(local, { providers: { p: { type: 'scripted', headers: { ApiKey: 'hidden', TOKEN: 'hidden', secret: 'hidden', Accept: 'visible' } } } });
  const child = run();
  assert.equal(child.status, 0);
  assert.doesNotMatch(child.stdout, /hidden/);
  assert.equal(child.stdout.split(' = *** ').length, 4);
  assert.match(child.stdout, /headers\.Accept = visible/);
});

test('nested projects apply outermost first and append rules and instructions across layers', t => {
  const { write, global, parent, local, env, json } = project(t);
  const layer = (name: string) => ({ theme: name, instructions: [name], permissions: [{ tool: name, action: 'ask' }] });
  write(global, layer('global'));
  write(parent, { ...layer('root'), motion: 'full' });
  write(local, layer('sub'));
  const { theme, ...inline } = layer('inline');
  env.FLAKELEDGER_CONFIG_CONTENT = JSON.stringify(inline);
  const { config } = json();
  assert.equal(config.theme, 'sub');
  assert.equal(config.motion, 'full');
  const order = ['global', 'root', 'sub', theme];
  assert.deepEqual(config.instructions, order);
  assert.deepEqual(config.permissions, order.map(tool => ({ tool, action: 'ask' })));
});

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { listAgents } from '../src/agent/prompt/agents.ts';
import { environmentBlock } from '../src/agent/prompt/environment.ts';
import { discoverInstructions } from '../src/agent/prompt/instructions.ts';
import { buildSystemPrompt, summaryPrompt, titlePrompt } from '../src/agent/prompt/system.ts';
import { resolveExecutable } from '../src/exec-path.ts';

async function workspace(t: TestContext) {
  const base = await mkdtemp(join(tmpdir(), 'flake-prompt-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const root = join(base, 'project');
  const configDir = join(base, 'global');
  await mkdir(root);
  const put = async (path: string, body = path) => {
    const file = join(base, path);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, body);
  };
  return { root, configDir, put };
}

function initGit(t: TestContext, cwd: string) {
  let git: string;
  try {
    git = resolveExecutable('git');
  } catch {
    t.skip('Git is unavailable');
    return false;
  }
  execFileSync(git, ['init', '--quiet', '--initial-branch=a08'], { cwd, timeout: 2_000, stdio: 'inherit' });
  return true;
}

test('discovers global, root, nested and configured instructions in order', async t => {
  const { root, configDir, put } = await workspace(t);
  if (!initGit(t, root)) return;
  await Promise.all([
    put('global/AGENTS.md', homedir()),
    put('project/AGENTS.md', 'root rules'),
    put('project/CLAUDE.md', 'lower priority root rules'),
    put('project/nested/CLAUDE.md', 'nested rules'),
    put('project/nested/.flakeledger/instructions.md', 'lower priority nested rules'),
    put('project/nested/deep/.flakeledger/instructions.md', 'deep rules'),
    put('project/docs/b.md', 'second glob hit'),
    put('project/docs/a.md', 'first glob hit'),
    put('project/docs/c.txt', 'explicit path'),
    put('project/.gitignore', 'docs/\n'),
  ]);
  const result = await discoverInstructions({
    cwd: join(root, 'nested', 'deep'), configDir,
    config: { instructions: ['../global/AGENTS.md', '/outside.md', 'C:outside.md', 'docs/c.txt', './docs/**/*.md'] },
  });
  assert.match(result.files[0]!.label, /^~\/.*\/global\/AGENTS\.md$/);
  assert.deepEqual(result.files.slice(1).map(file => file.label), [
    'AGENTS.md', 'nested/CLAUDE.md', 'nested/deep/.flakeledger/instructions.md', 'docs/c.txt', 'docs/a.md', 'docs/b.md',
  ]);
  assert.match(result.text, /<instructions source="AGENTS.md">\nroot rules\n<\/instructions>/);
  assert.equal(result.files[1]!.bytes, Buffer.byteLength('root rules'));
  assert.doesNotMatch(result.text, /lower priority/);
  assert.ok(!JSON.stringify(result).includes(homedir()));
});

test('uses cwd as the project root without Git and bounds UTF-8 instruction output', async t => {
  const { root, configDir, put } = await workspace(t);
  await put('AGENTS.md', 'outside project rules');
  const inputs = ['AGENTS.md', 'b.md', 'c.md', 'd.md', 'e.md'];
  await Promise.all(inputs.map(name => put(`project/${name}`, '界'.repeat(20_000))));
  const { files, text } = await discoverInstructions({ cwd: root, configDir, config: { instructions: inputs.slice(1) } });
  assert.equal(files[0]!.path, 'AGENTS.md');
  assert.ok(files.every(file => file.bytes <= 32 * 1024 && file.bytes % 3 === 0));
  assert.ok(Buffer.byteLength(text) <= 96 * 1024);
  assert.match(text, /truncated at 32 KB/);
  assert.match(text, /truncated at 96 KB total/);
  assert.doesNotMatch(text, /outside project rules|\uFFFD|source="e.md"/);
});

test('renders a bounded environment without querying Git', async t => {
  const { root, put } = await workspace(t);
  const options = {
    cwd: root, platform: 'test-platform', shell: join(homedir(), 'test-shell'),
    date: new Date(2026, 11, 17), git: false,
  };
  await put('project/dir/first.txt');
  await Promise.all(Array.from({ length: 41 }, (_, i) => put(`project/f-${String(i).padStart(2, '0')}`)));
  const outside = await environmentBlock(options);
  assert.match(outside, /Working directory: ~\//);
  assert.match(outside, /Platform: test-platform/);
  assert.match(outside, /Shell: test-shell/);
  assert.match(outside, /Date: 2026-12-17/);
  assert.match(outside, /Top-level entries: .*dir\//);
  assert.doesNotMatch(outside, /Git repo:|Branch:|Dirty files:|f-39|f-40/);
  assert.ok(!outside.includes(homedir()));
});

test('reports Git status inside and outside a worktree', async t => {
  const { root, put } = await workspace(t);
  const outside = await environmentBlock({ cwd: root });
  if (!initGit(t, root)) return;
  assert.match(outside, /Git repo: no/);
  await put('project/dir/first.txt');
  assert.match(await environmentBlock({ cwd: root }), /Git repo: yes\nBranch: a08\nDirty files: 1/);
});

test('builds mode-aware prompts, session prompts and agent definitions', () => {
  const options = {
    agent: 'build', mode: 'build' as const, tools: ['read', 'edit', 'verify'], custom: 'Custom guidance',
    instructions: '<instructions>Project guidance</instructions>',
    environment: `<environment>${homedir()}</environment>`,
  };
  const build = buildSystemPrompt(options);
  const plan = buildSystemPrompt({ ...options, agent: 'plan', tools: [] });
  const lean = build.split('\n\n').find(part => part.startsWith('Lean change:'))!;
  assert.ok(lean && lean.split(/\s+/).length < 250);
  for (const phrase of ['Reuse project code', 'standard library', 'smallest readable', 'speculative abstractions', 'unrequested files', 'dependency unless asked', 'what was skipped']) assert.ok(lean.includes(phrase));
  assert.match(build, /Models propose; code and execution decide\./);
  assert.match(build, /verify .*seeded replay/);
  assert.match(build, /Custom guidance[\s\S]*<environment>~<\/environment>[\s\S]*Project guidance/);
  assert.doesNotMatch(build, /Read and plan only/);
  assert.match(plan, /Read and plan only.*numbered plan/);
  assert.doesNotMatch(plan, /seeded replay/);
  assert.ok([build, plan].every(prompt => prompt.split(/\s+/).length < 1_200 && !prompt.includes(homedir())));
  assert.match(buildSystemPrompt({ ...options, mode: 'auto' }), /Respect denied actions/);
  const title = titlePrompt(`Update tests in ${homedir()}`);
  assert.match(title, /3–7 word session title/);
  assert.ok(!title.includes(homedir()));
  assert.match(summaryPrompt(), /goals.*decisions.*files touched.*open tasks.*exact next step/);
  const defaults = listAgents({});
  assert.deepEqual(defaults.map(({ id, mode, tools }) => ({ id, mode, tools })), [
    { id: 'build', mode: 'build', tools: 'all' },
    { id: 'plan', mode: 'plan', tools: ['read', 'list', 'glob', 'grep', 'todo', 'webfetch', 'task'] },
    { id: 'explore', mode: 'plan', tools: ['read', 'list', 'glob', 'grep'] },
    { id: 'general', mode: 'build', tools: 'all' },
  ]);
  assert.equal(listAgents({ mode: 'auto' })[0]!.mode, 'auto');
});

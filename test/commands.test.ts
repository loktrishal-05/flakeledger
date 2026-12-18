import assert from 'node:assert/strict';
import { main } from '../src/cli.ts';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { expandCommand, loadCommands } from '../src/agent/commands.ts';
import { TextBuffer } from '../src/tui/app/editor/buffer.ts';
import { slashCompleter } from '../src/tui/app/editor/complete.ts';
import { SessionView } from '../src/tui/app/session-view.ts';
import type { AppContext, View } from '../src/tui/app/view.ts';
import { ScreenBuffer } from '../src/tui/term/buffer.ts';

async function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'flake-cmd-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cwd = join(root, 'nested');
  const configDir = join(root, 'global');
  mkdirSync(join(root, '.git'));
  const config = { command: { local: { description: 'Configured', template: '!`never` $1' } } };
  const entries = {
    'global/config.json': JSON.stringify(config),
    'global/commands/check.md': 'global',
    'global/commands/help.md': 'shadow',
    '.flakeledger/commands/check.md': 'root',
    '.flakeledger/commands/git/commit.md': '---\ndescription: Git: commit\nagent: plan\nmodel: x/y\n---\n$ARGUMENTS|$1|$2|$3|$4|$9 @file',
    'nested/.flakeledger/commands/check.md': 'near !`echo ok` $1',
  };
  for (const [name, body] of Object.entries(entries)) {
    const path = join(root, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, body);
  }
  const commands = await loadCommands({ cwd, configDir, config });
  return { commands, cwd, configDir, get: (name: string) => commands.find(c => c.name === name)! };
}

test('nested project wins, namespaces and built-in warnings survive listing', async t => {
  const { commands, get, cwd, configDir } = await fixture(t);
  assert.deepEqual(commands.map(c => c.name), ['check', 'git:commit', 'help', 'local']);
  assert.equal(get('check').source, 'project');
  assert.match(get('check').template, /^near/);
  assert.match(get('help').warning!, /built-in/);
  const previous = process.cwd();
  const env = process.env.FLAKELEDGER_CONFIG_DIR;
  const trust = process.env.FLAKELEDGER_TRUST_PROJECT;
  let json = '';
  t.mock.method(console, 'log', (value: string) => { json = value; });
  try {
    process.chdir(cwd);
    process.env.FLAKELEDGER_CONFIG_DIR = configDir;
    process.env.FLAKELEDGER_TRUST_PROJECT = '1';
    assert.equal(await main(['commands', '--json']), 0);
  } finally {
    process.chdir(previous);
    if (trust === undefined) delete process.env.FLAKELEDGER_TRUST_PROJECT;
    else process.env.FLAKELEDGER_TRUST_PROJECT = trust;
    if (env === undefined) delete process.env.FLAKELEDGER_CONFIG_DIR;
    else process.env.FLAKELEDGER_CONFIG_DIR = env;
  }
  assert.deepEqual(JSON.parse(json), commands.map(({ name, source, description, warning }) =>
    ({ name, source, description, ...(warning && { warning }) })));
});

test('front matter, completion, quoted and empty arguments', async t => {
  const { commands, get } = await fixture(t);
  const buffer = new TextBuffer();
  buffer.insert('/git');
  const [item] = slashCompleter(commands).suggest(buffer);
  assert.equal(item?.detail, 'Git: commit');
  const args = '"one two"  \'three four\' "" five\\ six';
  assert.deepEqual(await expandCommand(get('git:commit'), args), {
    prompt: args + '|one two|three four||five six| @file', agent: 'plan', model: 'x/y', shellRan: [],
  });
});

test('only approved file fragments run, with bounded output and failure status', async t => {
  const { get } = await fixture(t);
  const cmd = get('check');
  assert.deepEqual(cmd.needsShell, ['echo ok']);
  assert.deepEqual((await expandCommand(cmd, '')).shellRan, []);
  const calls: string[] = [];
  const runShell = (line: string) => { calls.push(line); return ' ok\n'; };
  assert.equal((await expandCommand(get('local'), 'a', { runShell })).prompt, '!`never` a');
  assert.equal((await expandCommand(cmd, '!`extra`', { runShell })).prompt, 'near ok !`extra`');
  assert.deepEqual(calls, cmd.needsShell);
  const failed = await expandCommand(cmd, '', { runShell() { throw Object.assign(new Error(), { code: 7 }); } });
  assert.match(failed.prompt, /command failed: exit 7/);
  const large = await expandCommand(cmd, '', { runShell: () => 'a'.repeat(30000) });
  assert.equal(large.prompt.length, 20486);
});

test('session confirms shell, submits once and scopes turn settings', async t => {
  const { commands, cwd } = await fixture(t);
  let dialog: View | undefined;
  const turns: unknown[] = [];
  const calls: string[][] = [];
  const view = new SessionView({ commands, cwd,
    async runShell(command, dir) { calls.push([command, dir]); return 'ok'; },
    runTurn(prompt, _, turn) { turns.push([prompt, turn]); } });
  const ctx = {
    openDialog(v: View) { dialog = v; }, closeDialog() { dialog = undefined; },
    requestRender() {}, palette: { style: () => ({}) },
  } as unknown as AppContext;
  async function submit(text: string, answer?: string) {
    view.editor.text = text;
    view.action('input.submit', ctx);
    if (answer) {
      assert.ok(dialog);
      dialog.draw(new ScreenBuffer(80, 10), { x: 0, y: 0, width: 80, height: 10 }, ctx);
      dialog.handle({ type: 'key', name: answer, text: answer } as Parameters<View['handle']>[0], ctx);
    }
    do { await new Promise(resolve => setTimeout(resolve, 10)); } while (view.running);
  }
  await submit('/check a', 'n');
  assert.equal(turns.length, 0);
  assert.equal(calls.length, 0);
  await submit('/check a', 'y');
  assert.deepEqual(calls, [['echo ok', cwd]]);
  await submit('/git:commit test');
  await submit('normal');
  assert.deepEqual(turns, [
    ['near ok a', { agent: undefined, model: undefined }],
    ['test|test|||| @file', { agent: 'plan', model: 'x/y' }],
    ['normal', undefined],
  ]);
});

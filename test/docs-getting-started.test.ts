import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import test from 'node:test';
import { main } from '../src/cli.ts';

const guideUrl = new URL('../docs/getting-started.md', import.meta.url);
const guide = await readFile(guideUrl, 'utf8');

test('getting-started commands appear in CLI help', async t => {
  const output: string[] = [];
  t.mock.method(console, 'log', (line: string) => output.push(line));
  assert.equal(await main(['--help']), 0);
  const helpCommands = output.join('\n').split('\n').map(line => line.trim().split(' ')[0]);
  const spans = guide.matchAll(/(?<!`)`([^`\r\n]+)`(?!`)/g);
  const commands = [...spans].flatMap(([, span]) => [...span!.matchAll(/\bflakeledger (\w[\w-]*)\b/g)]);
  assert.ok(commands.length > 0);
  for (const [, command] of commands) {
    assert.ok(helpCommands.includes(command), `Missing command: ${command}`);
  }
});

test('getting-started relative links point to existing files', async () => {
  const links = [...guide.matchAll(/\]\(([^)]+)\)/g)];
  assert.ok(links.length > 0);
  for (const [, target] of links) {
    if (!target || target.startsWith('#') || URL.canParse(target)) continue;
    const file = new URL(target, guideUrl);
    assert.ok((await stat(file)).isFile(), `Missing linked file: ${target}`);
  }
});

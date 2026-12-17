import { lstat, readdir, readFile, realpath } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { FlakeConfig } from '../config/schema.ts';
import { projectDirectories } from './prompt/instructions.ts';

export const builtins = 'help clear mode model theme sessions new exit compact verify undo redo'.split(' ');
type Entry = NonNullable<FlakeConfig['command']>[string];
export type Command = Entry & {
  name: string; description: string; path?: string; source: 'global' | 'project' | 'config';
  warning?: string; needsShell: string[];
};

function parse(body: string): Entry {
  const lines = body.replaceAll('\r\n', '\n').split('\n');
  const end = lines.indexOf('---', 1);
  if (lines[0] !== '---' || end < 0) return { template: body };
  const entry: Entry = { template: lines.slice(end + 1).join('\n') };
  for (const line of lines.slice(1, end)) {
    const i = line.indexOf(':');
    if (i < 1) continue;
    const key = line.slice(0, i).trim();
    if (key === 'agent' || key === 'description' || key === 'model') entry[key] = line.slice(i + 1).trim();
  }
  return entry;
}

async function* files(dir: string, prefix = ''): AsyncGenerator<{ name: string; path: string }> {
  if (!(await lstat(dir).catch(() => undefined))?.isDirectory()) return;
  for (const item of await readdir(dir, { withFileTypes: true })) {
    const path = resolve(dir, item.name);
    const name = prefix + item.name;
    if (item.isDirectory()) yield* files(path, name + ':');
    else if (item.isFile() && item.name.endsWith('.md')) yield { path, name: name.slice(0, -3) };
  }
}

const shellPattern = /!`([^`]+)`/g;
type Options = { cwd: string; configDir: string; config: Pick<FlakeConfig, 'command'> };

export async function loadCommands({ cwd, configDir, config }: Options) {
  const commands = new Map<string, Command>();
  function add(name: string, entry: Entry, source: Command['source'], path?: string) {
    const needsShell = path ? Array.from(entry.template.matchAll(shellPattern), m => m[1]!) : [];
    const warning = builtins.includes(name) ? 'Shadowed by built-in /' + name : undefined;
    commands.set(name, { ...entry, name, description: entry.description ?? '', source, path, warning, needsShell });
  }
  async function scan(base: string, source: 'global' | 'project') {
    for await (const { name, path } of files(resolve(base, 'commands'))) {
      add(name, parse(await readFile(path, 'utf8')), source, path);
    }
  }
  await scan(resolve(cwd, configDir), 'global');
  for (const dir of projectDirectories(await realpath(cwd))) {
    const base = resolve(dir, '.flakeledger');
    if ((await lstat(base).catch(() => undefined))?.isDirectory()) await scan(base, 'project');
  }
  for (const [name, entry] of Object.entries(config.command ?? {})) add(name, entry, 'config');
  return [...commands.values()].sort((a, b) => a.name.localeCompare(b.name));
}

function splitArgs(args: string) {
  const words: string[] = [];
  let quote = '', word = '', started = false;
  for (let i = 0; i < args.length; i++) {
    const ch = args[i]!;
    if (!quote && /\s/.test(ch)) {
      if (started) words.push(word);
      started = false;
      word = '';
      continue;
    }
    started = true;
    if (ch === quote) quote = '';
    else if (!quote && (ch === '"' || ch === "'")) quote = ch;
    else if (ch === '\\' && quote !== "'" && i + 1 < args.length) word += args[++i];
    else word += ch;
  }
  if (started) words.push(word);
  return words;
}

type Runner = (command: string) => Promise<string> | string;

// Only supply a runner after approving the exact shell fragments from the file.
export async function expandCommand(cmd: Command, args: string, { runShell }: { runShell?: Runner } = {}) {
  const words = splitArgs(args);
  const shellRan: string[] = [];
  const outputs: string[] = [];
  if (runShell && cmd.path && cmd.source !== 'config') {
    for (const command of cmd.needsShell) {
      shellRan.push(command);
      try {
        const bytes = Buffer.from((await runShell(command)).trim());
        outputs.push(new TextDecoder().decode(bytes.subarray(0, 20480), { stream: bytes.length > 20480 }));
      } catch (error) {
        const code = error instanceof Error && 'code' in error && typeof error.code === 'number' ? error.code : -1;
        outputs.push(`[command failed: exit ${code}]`);
      }
    }
  }
  const prompt = cmd.template.replace(/!`[^`]+`|\$(ARGUMENTS|[1-9])/g, (token, key) => {
    if (!key) return outputs.shift() ?? token;
    return key === 'ARGUMENTS' ? args : words[Number(key) - 1] ?? '';
  });
  return { prompt, agent: cmd.agent, model: cmd.model, shellRan };
}

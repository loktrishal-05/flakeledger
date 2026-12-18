import type { FlakeConfig } from '../config/schema.ts';
import { discoverDocuments } from '../ext/documents.ts';

export const builtins = 'help clear mode model theme sessions new exit compact verify undo redo'.split(' ');
type Entry = NonNullable<FlakeConfig['command']>[string];
export type Command = Entry & {
  name: string; description: string; path?: string; source: 'global' | 'project' | 'config';
  warning?: string; needsShell: string[];
};

const shellPattern = /!`([^`]+)`/g;
type Options = { cwd: string; configDir: string; config: Pick<FlakeConfig, 'command'>; trusted?: boolean };

export async function loadCommands({ cwd, configDir, config, trusted }: Options) {
  const commands = new Map<string, Command>();
  function add(name: string, entry: Entry, source: Command['source'], path?: string) {
    const needsShell = path ? Array.from(entry.template.matchAll(shellPattern), m => m[1]!) : [];
    const warning = builtins.includes(name) ? 'Shadowed by built-in /' + name : undefined;
    commands.set(name, { ...entry, name, description: entry.description ?? '', source, path, warning, needsShell });
  }
  for await (const { name, path, source, body, fields } of discoverDocuments(cwd, configDir, 'commands')) {
    if (source === 'project' && trusted === false) continue;
    add(name, { template: body, description: fields.get('description'), agent: fields.get('agent'),
      model: fields.get('model') }, source, path);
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

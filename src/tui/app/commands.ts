import { safeChildEnv } from '../../security/env.ts';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { listAgents } from '../../agent/prompt/agents.ts';
import { resolveExecutable } from '../../exec-path.ts';
import { CommandPalette, type Command } from './dialogs/palette.ts';
import { Completer } from './editor/complete.ts';
import { PromptEditor } from './editor/editor.ts';
import { PromptHistory } from './editor/history.ts';
import { DraftStash } from './editor/stash.ts';
import type { AppContext } from './view.ts';

const commands: [string, string, Command['group'], string?][] = [
  ['new', 'New session', 'Session', 'session.new'],
  ['sessions', 'Switch session', 'Session', 'session.list'],
  ['undo', 'Undo turn', 'Session', 'session.undo'],
  ['redo', 'Redo turn', 'Session', 'session.redo'],
  ['compact', 'Compact conversation', 'Session', 'session.compact'],
  ['review-turn', 'Toggle end-of-turn review', 'Agent'],
  ['verify', 'Verify session ledger', 'Session'],
  ['clear', 'Clear transcript', 'Session'],
  ['agent', 'Switch agent', 'Agent'],
  ['model', 'Choose model', 'Model', 'model.list'],
  ['theme', 'Choose theme', 'View', 'theme.list'],
  ['sidebar', 'Toggle sidebar', 'View', 'sidebar.toggle'],
  ['help', 'Help', 'System', 'app.help'],
  ['exit', 'Quit', 'System', 'app.exit'],
];

export const bindings = new Map(commands.map(([name, , , key]) => [key, name]));
export const agents = listAgents({});

export function openPalette(ctx: AppContext, run: (prompt: string) => void) {
  const palette = new CommandPalette(commands.map(([id, title, group, keybind]) => ({
    id, title, group, keybind, run: () => run('/' + id),
  })), ctx.keymap, ctx.recent, ctx.caps.unicode);
  void palette.completion;
  void ctx.dialogs.push(palette);
}

function projectFiles(cwd: string) {
  let expires = 0;
  let files: string[] = [];
  return () => {
    if (Date.now() < expires) return files;
    expires = Date.now() + 30_000;
    try {
      files = execFileSync(resolveExecutable('git'), ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
        cwd, env: safeChildEnv(), encoding: 'utf8', timeout: 2000, maxBuffer: 16 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'],
      }).split('\0', 5000).filter(Boolean);
    } catch { files = []; }
    return files;
  };
}

export function createEditor(cwd: string, root: string | undefined, onSubmit: (text: string) => void) {
  return new PromptEditor({
    onSubmit,
    history: new PromptHistory(root && join(root, 'prompt-history.jsonl')),
    stash: new DraftStash(root && join(root, 'prompt-stash.jsonl')),
    completer: new Completer({
      files: projectFiles(cwd), agents: () => agents,
      commands: () => [...commands.map(([name, description]) => ({ name, description })),
        { name: 'mode', description: 'Set plan, build or auto mode' }],
    }),
  });
}

// Completer quotes paths containing spaces and escapes embedded quotes and backslashes.
function quotedPath(text: string, start: number) {
  let file = '';
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') return { file, end: i + 1 };
    if (ch === '\\' && (text[i + 1] === '"' || text[i + 1] === '\\')) file += text[++i];
    else file += ch;
  }
}

export function attachments(text: string) {
  const files = new Set<string>();
  const marker = /(?:^|\s)@("|[^@"\s]\S*)/gu;
  let match;
  while ((match = marker.exec(text)) !== null) {
    if (match[1] !== '"') files.add(match[1]!);
    else {
      const path = quotedPath(text, marker.lastIndex);
      if (!path) break;
      if (path.file) files.add(path.file);
      marker.lastIndex = path.end;
    }
  }
  return [...files];
}

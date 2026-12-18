import { accessSync, constants } from 'node:fs';
import { resolveExecutable } from '../../exec-path.ts';
import { diagnostic } from '../../ledger.ts';
import { SnapshotStore, Timeline } from '../../session/snapshots.ts';
import type { AppContext } from './view.ts';

export function sessionUndo(ctx: AppContext | undefined, cwd: string, dataDir: string, sessionId: string, print?: (text: string) => void) {
  let timeline: Timeline | undefined;
  let reason = 'project directory is not writable';
  try {
    accessSync(cwd, constants.W_OK);
    reason = 'Git is unavailable';
    resolveExecutable('git');
    reason = 'invalid snapshot directory';
    timeline = new Timeline(new SnapshotStore({ cwd, dataDir, sessionId }));
  } catch { /* Report the failed prerequisite on use. */ }

  function notify(text: string, kind: 'success' | 'warn') {
    if (!ctx) return print?.(text);
    ctx.toasts.push({ kind, text, ttlMs: 6000 }, ctx.now());
    ctx.requestRender();
  }
  const disabled = () => notify('Undo disabled: ' + reason, 'warn');

  async function capture(stage: 'beforeTurn' | 'afterTurn', turn: number) {
    if (!timeline) {
      if (stage === 'beforeTurn') disabled();
      return;
    }
    try { await timeline[stage](turn); }
    catch (error) {
      reason = diagnostic(error);
      timeline = undefined;
      disabled();
    }
  }

  async function restore(direction: 'undo' | 'redo') {
    if (!timeline) return disabled();
    const { turn, files } = await timeline[direction]();
    const label = ctx ? (direction === 'undo' ? 'Undid' : 'Redid') : direction;
    const names = files.map(file => file.path).join(', ');
    notify(`${label} turn ${turn} · ${files.length} file${files.length === 1 ? '' : 's'}  ${names}`, 'success');
  }
  return { capture, restore };
}

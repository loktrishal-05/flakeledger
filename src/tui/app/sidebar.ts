import type { Rect, ScreenBuffer } from '../term/buffer.ts';
import type { McpStatus } from '../../agent/mcp.ts';
import { drawProgress } from '../ui/progress.ts';
import { drawText, type Line } from '../ui/text.ts';
import { money } from './status.ts';
import type { Transcript } from './transcript.ts';
import type { AppContext } from './view.ts';

export type Chain = { events: number; ok: boolean };
export function changeLine(ctx: AppContext, path: string, change: { additions: number; deletions: number }): Line {
  return [
    { text: path, style: ctx.palette.style('textPrimary') },
    { text: ` +${change.additions}`, style: ctx.palette.style('diffAdded') },
    { text: ` −${change.deletions}`, style: ctx.palette.style('diffRemoved') },
  ];
}

export function drawSidebar(buf: ScreenBuffer, r: Rect, ctx: AppContext, t: Transcript, chain?: Chain,
  getMcpStatus?: () => McpStatus[] | undefined) {
  const { palette, symbols } = ctx;
  buf.fill(r, ' ', { bg: palette.style('surface').fg });
  const lines: Line[] = [];
  const label = (text: string) => lines.push([{ text, style: palette.style('accent', { bold: true }) }]);
  const row = (text: string, strike = false) => lines.push([{ text, style: palette.style('textSecondary', { strike }) }]);
  label(t.title || 'Untitled session');
  let meter = -1;
  if (t.window || t.input || t.output) {
    label('Context');
    if (t.window) {
      meter = lines.length;
      row(`                 ${Math.round(100 * t.context / t.window)}%`);
      row(`${t.context} / ${t.window}`);
    }
    row(`${t.input} in  ${t.output} out  ${money(t.cost)}`);
  }
  if (t.todos.length) label('Todos');
  const marks = { ...symbols, done: symbols.verified, cancelled: symbols.fail };
  for (const item of t.todos) row(`${marks[item.status]} ${item.text}`, item.status === 'cancelled');
  if (t.changes.size) label('Changed files');
  for (const [path, change] of t.changes) lines.push(changeLine(ctx, path, change));
  if (t.events || chain) {
    label('Ledger');
    row(`${chain?.events ?? t.events} events`);
    if (chain) row(chain.ok ? `chain verified ${symbols.verified}` : 'chain invalid');
  }
  label('MCP servers');
  const servers = getMcpStatus?.();
  if (!servers?.length) row(servers ? 'Connecting…' : 'none configured');
  for (const server of servers ?? []) {
    if (server.status === 'disabled') row(`○ ${server.name}  disabled`);
    else if (server.status === 'failed') lines.push([{ text: `× ${server.name}`, style: palette.style('failure') }]);
    else lines.push([{ text: `● ${server.name}  ${server.tools} tools`, style: palette.style('pass') }]);
  }
  drawText(buf, { ...r, x: r.x + 2, width: r.width - 3 }, lines, { ellipsis: true });
  if (meter >= 0 && meter < r.height) drawProgress(buf, r.x + 2, r.y + meter, 15, t.context, t.window,
    { style: palette.style('running'), emptyStyle: { bg: palette.style('rule').fg } });
}

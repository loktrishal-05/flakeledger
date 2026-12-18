import type { Mode } from '../../agent/permissions.ts';
import type { Rect, ScreenBuffer } from '../term/buffer.ts';
import { stringWidth } from '../term/width.ts';
import { spinnerFrame } from '../ui/spinner.ts';
import { drawLine, fit } from '../ui/text.ts';
import type { AppContext } from './view.ts';

export type Status = { mode: Mode; agent: string; model: string; branch?: string; tokens: number; cost?: number; elapsed?: number };
const colors = { plan: 'proposed', build: 'accent', auto: 'unstable' } as const;
export const money = (cost?: number) => cost === undefined ? '—' : `$${cost.toFixed(4)}`;

export function drawStatus(buf: ScreenBuffer, r: Rect, { palette }: AppContext, s: Status) {
  if (!r.height || !r.width) return;
  const bg = palette.style('surfaceRaised').fg;
  const style = palette.style('textSecondary', { bg });
  buf.fill(r, ' ', style);
  const middle = s.elapsed === undefined ? 'ready' : `${spinnerFrame('ledger', s.elapsed)} working`;
  const hint = 'ctrl+p commands';
  const right = `${s.tokens} tok ${money(s.cost)} ${s.branch ?? ''}  ${hint}`;
  const center = Math.trunc((r.width - stringWidth(middle)) / 2);
  // The renderer leaves the bottom-right cell untouched to avoid scrolling.
  const end = r.width - 1;
  const rightX = end - stringWidth(right);
  const left = [
    { text: ` ${s.mode.toUpperCase()} `, style: palette.style(colors[s.mode], { bold: true, inverse: true, bg }) },
    { text: ` ${s.agent}  ${s.model}`, style },
  ];
  const showCenter = center >= 9;
  drawLine(buf, r.x, r.y, fit(left, showCenter ? center - 1 : r.width), r.width);
  if (showCenter) buf.write(r.x + center, r.y, middle, palette.style('running', { bg }));
  if (rightX > center + stringWidth(middle)) buf.write(r.x + rightX, r.y, right, style);
  else if (end - hint.length > center + stringWidth(middle)) buf.write(r.x + end - hint.length, r.y, hint, style);
}

import { isRecord } from '../../config/schema.ts';
import { MarkdownStream, renderMarkdown } from '../render/markdown.ts';
import { highlight } from '../render/syntax.ts';
import type { Rect, ScreenBuffer } from '../term/buffer.ts';
import type { InputEvent } from '../term/keys.ts';
import { stringWidth, truncate } from '../term/width.ts';
import { ScrollView } from '../ui/scroll.ts';
import { spinnerFrame } from '../ui/spinner.ts';
import { drawText, wrap, type Line } from '../ui/text.ts';
import { changeLine } from './sidebar.ts';
import { money } from './status.ts';
import type { Item, Message, ToolCard, Transcript } from './transcript.ts';
import type { AppContext } from './view.ts';

const icons = new Map(Object.entries({ bash: '$', read: '↳', edit: '±', apply_patch: '±', write: '+', grep: '?', todo: '☐' }));
const duration = (ms: number) => ms < 1000 ? `${Math.round(ms)}ms` : `${(ms / 1000).toFixed(1)}s`;

function details(card: ToolCard, ctx: AppContext): Line[] {
  const input = isRecord(card.input) ? card.input : {};
  const { output, meta } = card.result!;
  if (card.tool === 'bash') {
    const tail = output.trimEnd().split('\n').slice(-12);
    return [`$ ${input.command ?? ''}`, ...tail].map(text => [{ text }]);
  }
  if (card.tool === 'edit' || card.tool === 'apply_patch') {
    const diff = meta?.diff ?? (card.tool === 'apply_patch' && card.result!.ok ? input.patch : undefined) ?? output;
    return highlight(String(diff), 'diff', ctx.palette);
  }
  return output.split('\n').map(text => [{ text }]);
}

function toolLines(card: ToolCard, width: number, ctx: AppContext, expanded: boolean): Line[] {
  const { symbols, palette } = ctx;
  const { result, stopped } = card;
  const pending = !result && !stopped && card.decision === 'pending';
  const color = pending ? 'blocked' : 'textSecondary';
  const icon = icons.get(card.tool) ?? '◆';
  let mark = spinnerFrame('ledger', ctx.now());
  if (result || stopped) mark = result?.ok ? symbols.verified : symbols.fail;
  if (pending) mark = symbols.blocked;
  const time = result ? ` ${duration(result.durationMs)}` : '';
  const title = truncate(`${icon} ${card.title ?? card.tool}`, Math.max(1, width - stringWidth(mark + time) - 1));
  const lines: Line[] = [[
    { text: title, style: palette.style(color, { bold: true }) },
    { text: ` ${mark}`, style: palette.style(result && !result.ok ? 'failure' : color) },
    { text: time, style: palette.style('textMuted', { dim: true }) },
  ]];
  const progress = card.tool === 'task' ? card.progress : result ? [] : card.progress.slice(-3);
  for (const text of progress) lines.push([{ text }]);
  if (result && expanded) return lines.concat(details(card, ctx));
  return lines;
}

export class TranscriptView {
  readonly model: Transcript;
  readonly #expanded = new Set<number>();
  readonly #hits = new Map<number, number>();
  readonly #streams = new Map<number, { stream: MarkdownStream; length: number }>();
  #ctx!: AppContext;
  #seen: readonly Item[] = [];
  #revision = -1;
  #right = 0;
  #palette?: AppContext['palette'];
  readonly scroll = new ScrollView({
    count: () => this.model.items.length,
    measure: (i, width) => this.#lines(i, width).length,
    render: (i, buf, rect, top) => {
      const item = this.model.items[i]!;
      if (item.kind === 'user') buf.fill(rect, ' ', { bg: this.#ctx.palette.style('surface').fg });
      if (item.kind === 'tool' && item.result && !top) this.#hits.set(rect.y + 1, i);
      drawText(buf, rect, this.#lines(i, rect.width).slice(top));
    },
  });

  constructor(model: Transcript) { this.model = model; }

  draw(buf: ScreenBuffer, rect: Rect, ctx: AppContext) {
    this.#ctx = ctx;
    if (this.#palette !== ctx.palette) {
      this.#palette = ctx.palette;
      this.#streams.clear();
      this.scroll.invalidate();
    }
    this.#right = rect.x + rect.width;
    if (this.#revision !== this.model.revision) {
      const items = this.model.items;
      this.#seen.forEach((item, i) => { if (item !== items[i]) this.scroll.invalidate(i); });
      this.#seen = items.slice();
      this.#revision = this.model.revision;
    }
    this.#hits.clear();
    this.scroll.draw(buf, rect);
  }

  #toggle(i: number) {
    if (i < 0) return false;
    if (!this.#expanded.delete(i)) this.#expanded.add(i);
    this.scroll.invalidate(i);
    return true;
  }

  action(name: string) {
    switch (name) {
      case 'messages.page.up': this.scroll.pageUp(); break;
      case 'messages.page.down': this.scroll.pageDown(); break;
      case 'messages.first': this.scroll.scrollBy(-Infinity); break;
      case 'messages.last': this.scroll.scrollToBottom(); break;
      case 'tool.details': return this.#toggle(this.model.items.findLastIndex(item => item.kind === 'tool' && !!item.result));
      default: return false;
    }
    return true;
  }

  handle(event: InputEvent, speed = 3) {
    if (event.type !== 'mouse' || event.x > this.#right) return false;
    if (event.action === 'down') return this.#toggle(this.#hits.get(event.y) ?? -1);
    if (event.action === 'wheel-up') this.scroll.scrollBy(-speed);
    else if (event.action === 'wheel-down') this.scroll.scrollBy(speed);
    else return false;
    return true;
  }

  #markdown(i: number, item: Message, width: number): Line[] {
    const { palette } = this.#ctx;
    if (!item.streaming) {
      this.#streams.delete(i);
      return renderMarkdown(item.text, width, palette);
    }
    const state = this.#streams.get(i) ?? { stream: new MarkdownStream(palette), length: 0 };
    if (item.text.length > state.length) state.stream.append(item.text.slice(state.length));
    state.length = item.text.length;
    this.#streams.set(i, state);
    const lines = [...state.stream.lines(width)];
    const last = lines.pop() ?? [];
    if (stringWidth(last.map(s => s.text).join('')) >= width) lines.push(last, [{ text: '█' }]);
    else lines.push([...last, { text: '█' }]);
    return lines;
  }

  #lines(i: number, width: number): Line[] {
    const item = this.model.items[i]!;
    const ctx = this.#ctx;
    const { palette } = ctx;
    const dim = palette.style('textMuted', { dim: true });
    switch (item.kind) {
      case 'assistant': return this.#markdown(i, item, width);
      case 'user': {
        const bg = palette.style('surface').fg;
        return wrap(item.text, Math.max(1, width - 2)).map((text, n) => [
          { text: n ? '  ' : '❯ ', style: palette.style('accent', { bg }) },
          { text, style: palette.style('textPrimary', { bg }) },
        ]);
      }
      case 'reasoning': return [[{ text: `Thinking… ${item.text.split('\n', 1)[0]}`, style: dim }]];
      case 'tool': return toolLines(item, width, ctx, this.#expanded.has(i));
      case 'file': return [changeLine(ctx, item.change.path, item.change)];
      case 'warning': return wrap(item.text, width).map(text => [{ text, style: palette.style('unstable') }]);
      case 'error': return wrap(item.text, width).map(text => [{ text, style: palette.style('failure') }]);
      case 'verification': return [[{ text: `Verification: ${item.status}`,
        style: palette.style(item.status === 'verified' ? 'pass' : item.status === 'failed' ? 'failure' : 'blocked') }]];
      case 'summary': {
        const text = [item.reason, item.verification && `verification: ${item.verification}`, duration(item.durationMs),
          `${item.tokens} tokens`, money(item.cost)].filter(Boolean).join(' · ');
        return wrap(text, width).map(text => [{ text, style: dim }]);
      }
      case 'verify': {
        const ratio = (item.done ?? 0) / (item.total || 1);
        const n = Math.max(0, Math.min(10, Math.round(10 * ratio)));
        return [[{ text: `Verify ${item.target} ${'█'.repeat(n)}${'░'.repeat(10 - n)} ${item.verdict ?? ''}` }]];
      }
    }
  }
}

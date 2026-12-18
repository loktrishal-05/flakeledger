import type { Answer, Question } from '../../agent/tools/types.ts';
import type { EventPayload } from '../../agent/events.ts';
import type { ApprovalRequest } from '../../agent/session.ts';
import { isRecord } from '../../config/schema.ts';
import { highlight } from '../render/syntax.ts';
import type { Rect, ScreenBuffer } from '../term/buffer.ts';
import type { InputEvent } from '../term/keys.ts';
import { drawText, wrap, type Line } from '../ui/text.ts';
import type { AppContext } from './view.ts';

type Choice = Exclude<EventPayload<'tool.approval'>['decision'], 'pending'>;
const choices = new Map<string, Choice>([['y', 'allow-once'], ['a', 'allow-session'], ['A', 'allow-always'], ['n', 'deny']]);
const legend = '[y] allow once  [a] allow for session  [A] always (save to project)  [n] deny';

function preview(input: unknown) {
  if (!isRecord(input)) return '';
  if (typeof input.patch === 'string') return input.patch;
  if (typeof input.oldString === 'string') return `-${input.oldString}\n+${input.newString}`;
  return '';
}

export class Approvals {
  #queue = new Map<string, { req: ApprovalRequest; answer: ReturnType<typeof Promise.withResolvers<Choice>> }>();
  #offset = 0;
  #last = 0;
  #shown?: string;
  #questions: { q: Question; resolve: (value: Answer) => void; picks: Set<number>; text: string }[] = [];
  get questioning() { return this.#questions.length > 0; }
  get pending() { return this.questioning || this.#queue.size > 0; }

  question(q: Question) {
    return new Promise<Answer>(resolve => this.#questions.push({ q, resolve, text: '', picks: new Set() }));
  }

  #respond(event: InputEvent) {
    const current = this.#questions[0]!;
    const { q, picks, text } = current;
    if (event.type === 'paste') current.text += event.text;
    if (event.type !== 'key') return;
    if (event.name === 'escape' || event.name === 'enter') {
      const values = Array.from(picks, i => q.options![i]!);
      const selected = q.multiple && values.length ? values : values[0];
      this.#questions.shift()?.resolve(event.name === 'escape' ? undefined : text || selected);
    } else if (event.name === 'backspace') current.text = [...text].slice(0, -1).join('');
    else if (event.text) {
      const index = Number(event.text) - 1;
      if (!text && q.options?.[index]) {
        if (!q.multiple) picks.clear();
        if (!picks.delete(index)) picks.add(index);
      } else current.text += event.text;
    }
  }

  ask(req: ApprovalRequest) {
    const answer = this.#queue.get(req.callId)?.answer ?? Promise.withResolvers<Choice>();
    this.#queue.set(req.callId, { req, answer });
    return answer.promise;
  }

  resolve(callId: string, choice: Choice) {
    this.#queue.get(callId)?.answer.resolve(choice);
    this.#queue.delete(callId);
    if (this.#shown === callId) {
      this.#shown = undefined;
      this.#offset = 0;
    }
  }

  cancel() {
    for (const item of this.#questions.splice(0)) item.resolve(undefined);
    for (const id of this.#queue.keys()) this.resolve(id, 'deny');
  }

  handle(event: InputEvent) {
    if (this.questioning) return this.#respond(event);
    const first = this.#queue.keys().next().value;
    if (first === undefined || event.type !== 'key') return;
    if (event.name === 'down') this.#offset = Math.min(this.#offset + 1, this.#last);
    if (event.name === 'up') this.#offset = Math.max(0, this.#offset - 1);
    const choice = choices.get(event.text ?? '');
    if (choice && (choice === 'deny' || this.#shown === first)) this.resolve(first, choice);
  }

  draw(buf: ScreenBuffer, r: Rect, ctx: AppContext) {
    this.#shown = undefined;
    const first = this.#queue.values().next().value;
    if (!r.height || !r.width) return 0;
    const style = ctx.palette.style('blocked', { bold: true });
    const rows = (text: string): Line[] => wrap(text, r.width, { hard: true }).map(text => [{ text, style }]);
    const current = this.#questions[0];
    if (current) {
      const { q, picks, text } = current;
      const options = q.options?.map((item, i) => `[${i + 1}] ${picks.has(i) ? '* ' : ''}${item}`) ?? [];
      const lines = [q.question, ...options, 'Type or pick by number | Enter submit | Esc skip', '> ' + text]
        .flatMap(rows).slice(-r.height);
      drawText(buf, { ...r, y: r.y + r.height - lines.length, height: lines.length }, lines);
      return lines.length;
    }
    if (!first) return 0;
    const { tool, target, input } = first.req;
    const body = rows(`Approve ${tool}: ${JSON.stringify(target)}\n${first.req.reason}${tool === "bash" ? "\n" + first.req.title : ""}`);
    const diff = preview(input);
    if (diff) body.push(...highlight(diff, 'diff', ctx.palette).slice(0, 6));
    const footer = rows(legend);
    const size = Math.max(1, r.height - footer.length - 1);
    this.#last = Math.max(0, body.length - size);
    this.#offset = Math.min(this.#offset, this.#last);
    if (this.#offset === this.#last) this.#shown = first.req.callId;
    const lines = body.slice(this.#offset, this.#offset + size);
    if (this.#last) lines.push(...rows('↑/↓ review to end'));
    lines.push(...footer);
    const height = Math.min(lines.length, r.height);
    drawText(buf, { ...r, y: r.y + r.height - height, height }, lines);
    return height;
  }
}

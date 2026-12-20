import type { AgentEvent, EventPayload } from '../../agent/events.ts';
import { titleFromPrompt } from '../../session/history.ts';

export type ToolCard = EventPayload<'tool.call'> & {
  kind: 'tool'; progress: readonly string[]; decision?: EventPayload<'tool.approval'>['decision'];
  result?: EventPayload<'tool.result'>; stopped?: boolean;
};
export type Message = { kind: 'assistant' | 'reasoning'; messageId: string; text: string; streaming: boolean };
export type Item = Message | ToolCard | { kind: 'user' | 'error' | 'warning'; text: string }
  | { kind: 'file'; change: EventPayload<'file.changed'> }
  | ({ kind: 'summary'; tokens: number; cost?: number } & EventPayload<'turn.end'>)
  | ({ kind: 'verification' } & EventPayload<'verify.status'>)
  | ({ kind: 'verify' } & EventPayload<'verify.progress'>);

export class Transcript {
  readonly #items: Item[] = [];
  readonly #open = new Map<string, number>();
  readonly changes = new Map<string, { additions: number; deletions: number }>();
  #tokens = 0;
  #cost?: number;
  title = '';
  todos: EventPayload<'todo.update'>['items'] = [];
  input = 0;
  output = 0;
  cost?: number;
  context = 0;
  window = 0;
  events = 0;
  revision = 0;
  running = false;
  get items(): readonly Readonly<Item>[] { return this.#items; }

  #put(key: string, item: Item) {
    const index = this.#open.get(key) ?? this.#items.length;
    this.#items[index] = item;
    this.#open.set(key, index);
  }

  #get(key: string) { return this.#items[this.#open.get(key) ?? -1]; }

  #message(e: Extract<AgentEvent, { type: 'message.end' | 'text.delta' | 'reasoning.delta' }>) {
    const kind = e.type === 'reasoning.delta' ? 'reasoning' : 'assistant';
    const key = `${kind}:${e.messageId}`;
    const previous = this.#get(key);
    const streaming = e.type !== 'message.end';
    const prefix = streaming && previous?.kind === kind ? previous.text : '';
    this.#put(key, { kind, messageId: e.messageId, text: prefix + e.text, streaming });
    if (!streaming) this.#open.delete(key);
  }

  #tool(e: Extract<AgentEvent, { callId: string }>) {
    const key = `tool:${e.callId}`;
    const card = this.#get(key);
    if (e.type === 'tool.call') return this.#put(key, { ...e, kind: 'tool', progress: [] });
    if (card?.kind !== 'tool') return;
    if (e.type === 'tool.progress') this.#put(key, { ...card, progress: [...card.progress, ...e.text.trimEnd().split('\n')] });
    if (e.type === 'tool.approval') this.#put(key, { ...card, decision: e.decision });
    if (e.type === 'tool.result') {
      this.#put(key, { ...card, result: e });
      this.#open.delete(key);
    }
  }

  clearMessages() {
    this.revision++;
    this.#items.length = 0;
    this.#open.clear();
  }

  finish() {
    this.revision++;
    this.running = false;
    for (const index of this.#open.values()) {
      const item = this.#items[index]!;
      if ('streaming' in item) this.#items[index] = { ...item, streaming: false };
      if (item.kind === 'tool') this.#items[index] = { ...item, stopped: true };
    }
    this.#open.clear();
  }

  apply(e: AgentEvent): void {
    this.events++;
    this.revision++;
    if ('callId' in e) return this.#tool(e);
    if ('messageId' in e) return this.#message(e);
    if ('target' in e) {
      const key = `verify:${e.target}`;
      const prior = this.#get(key);
      const track = prior?.kind === 'verify' ? prior : undefined;
      this.#put(key, { ...track, ...e, kind: 'verify' });
      if (e.type === 'verify.end') this.#open.delete(key);
      return;
    }
    switch (e.type) {
      case 'session.start': this.title = e.title ?? ''; break;
      case 'turn.start':
        this.finish();
        this.running = true;
        this.title ||= titleFromPrompt(e.prompt);
        this.#tokens = 0;
        this.#cost = undefined;
        this.#items.push({ kind: 'user', text: e.prompt });
        break;
      case 'todo.update': this.todos = e.items; break;
      case 'file.changed': {
        const old = this.changes.get(e.path);
        this.changes.set(e.path, { additions: (old?.additions ?? 0) + e.additions, deletions: (old?.deletions ?? 0) + e.deletions });
        this.#items.push({ kind: 'file', change: e });
        break;
      }
      case 'review.verdict': this.#items.push({ kind: 'warning', text: `Review (${e.verdict}): ${e.message}` }); break;
      case 'scope.warning': this.#items.push({ kind: 'warning', text: e.message }); break;
      case 'error': this.#items.push({ kind: 'error', text: e.message }); break;
      case 'verify.status': this.#items.push({ kind: 'verification', status: e.status, candidateHash: e.candidateHash }); break;
      case 'usage':
        this.input += e.inputTokens;
        this.output += e.outputTokens;
        this.#tokens += e.inputTokens + e.outputTokens;
        if (e.costUsd !== undefined) {
          this.cost = (this.cost ?? 0) + e.costUsd;
          this.#cost = (this.#cost ?? 0) + e.costUsd;
        }
        this.context = e.contextTokens ?? e.inputTokens;
        this.window = e.contextWindow ?? this.window;
        break;
      case 'turn.end':
        this.finish();
        const previous = this.#items.at(-1);
        if (previous?.kind === 'verification' && previous.status === e.verification) this.#items.pop();
        this.#items.push({ ...e, kind: 'summary', tokens: this.#tokens, cost: this.#cost });
        break;
      case 'session.end': this.finish(); break;
    }
  }
}

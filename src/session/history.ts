import type { AgentEvent } from '../agent/events.ts';
import { sliceByWidth } from '../tui/term/width.ts';

export function titleFromPrompt(prompt: string) {
  const first = prompt.split(/[\r\n]/, 1)[0]!.trim();
  const words = first.split(/\s+/).filter(word => !word.startsWith('@'));
  const start = words.findIndex(word => !/^\/[\w-]+$/.test(word));
  return start < 0 ? '' : sliceByWidth(words.slice(start).join(' '), 0, 60).trimEnd();
}

export function historyFromEvents(events: readonly AgentEvent[]) {
  const turns = new Map<number, {
    prompt: string;
    messages: Map<string, string>;
    calls: Map<string, { tool: string; title: string; ok: boolean }>;
  }>();
  for (const event of events) {
    if (event.type === 'turn.start') {
      turns.set(event.turn, { prompt: event.prompt, messages: new Map(), calls: new Map() });
    }
    const entry = turns.get(event.turn);
    if (!entry) continue;
    switch (event.type) {
      case 'text.delta':
        entry.messages.set(event.messageId, (entry.messages.get(event.messageId) ?? '') + event.text);
        break;
      case 'message.end':
        entry.messages.set(event.messageId, event.text);
        break;
      case 'tool.call':
        entry.calls.set(event.callId, { tool: event.tool, title: event.title ?? event.tool, ok: false });
        break;
      case 'tool.result': {
        const call = entry.calls.get(event.callId);
        if (call) call.ok = event.ok;
        break;
      }
    }
  }
  return Array.from(turns, ([turn, { prompt, messages, calls }]) => ({
    turn, prompt, assistantText: [...messages.values()].join('\n'), tools: [...calls.values()],
  }));
}

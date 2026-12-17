import { runAgent, type Message, type ModelProvider } from '@future-agi/omega-core';
import { summaryPrompt, titlePrompt } from './prompt/system.ts';

type History = readonly Message[];
function body(message: Message) {
  return typeof message.content === 'string' ? message.content : JSON.stringify(message.content);
}

export function estimate(history: History) {
  return Math.ceil(history.reduce((n, m) => n + body(m).length + (JSON.stringify(m.toolCalls)?.length ?? 0), 0) / 4);
}

export function shouldCompact({ contextTokens, contextWindow, threshold = 0.85 }: {
  contextTokens: number; contextWindow?: number; threshold?: number;
}) {
  return !!contextWindow && contextTokens >= contextWindow * threshold;
}

export function pruneToolOutputs(history: History, { keepRecentTurns = 2, maxChars = 2000 } = {}) {
  let cut = history.length;
  while (cut && keepRecentTurns > 0) {
    if (history[--cut]?.role === 'user') keepRecentTurns--;
  }
  return history.map((message, index) => {
    if (index >= cut || message.role !== 'tool') return message;
    const size = body(message).length;
    return size > maxChars ? { ...message, content: `[output pruned: ${size} chars]` } : message;
  });
}

async function ask(model: ModelProvider, instructions: string, input: string, signal?: AbortSignal) {
  const output = await runAgent({ name: 'Editor', model: model.id, instructions, tools: [] }, input,
    { providers: [model], maxTurns: 1, run: { signal } });
  const content = output.content;
  return (typeof content === 'string' ? content : content.map(p => p.type === 'text' ? p.text : '').join('')).trim();
}

export async function generateTitle(model: ModelProvider, prompt: string) {
  const fallback = prompt.split(/[\r\n]/, 1)[0]!.slice(0, 50);
  try {
    const title = await ask(model, titlePrompt(prompt), 'Write the title.');
    return title.split(/[\r\n]/, 1)[0]!.slice(0, 60) || fallback;
  } catch {
    return fallback;
  }
}

export async function compactHistory({ model, history, keepRecent = 4, signal }: {
  model: ModelProvider; history: History; keepRecent?: number; signal?: AbortSignal;
}) {
  const before = estimate(history);
  let cut = Math.max(0, history.length - keepRecent);
  while (cut > 0 && cut < history.length && history[cut]?.role !== 'user') cut--;
  if (!cut) return { history: history.slice(), before, after: before };
  const summary = await ask(model, summaryPrompt() + ' Use headings for Goal, Decisions, Files, Todos and Next step.',
    JSON.stringify(history.slice(0, cut)), signal);
  if (!summary) throw new Error('Empty conversation summary');
  const next: Message[] = [{ role: 'user', content: 'Summary of earlier conversation:\n' + summary }, ...history.slice(cut)];
  return { history: next, before, after: estimate(next) };
}

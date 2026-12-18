import type { AgentEvent } from '../agent/events.ts';
import { titleFromPrompt } from './history.ts';

export type SessionStart = Extract<AgentEvent, { type: 'session.start' }> & { importedFrom?: string };
export type SessionMeta = {
  id: string;
  title: string;
  cwd: string;
  cwdHash?: string;
  model: string;
  agent: string;
  createdAt: string;
  updatedAt: string;
  turns: number;
  parentId?: string;
  forkedAtTurn?: number;
  importedFrom?: string;
  costUsd: number;
  inputTokens: number;
  outputTokens: number;
};

export function metadata(start: SessionStart, events: readonly AgentEvent[]): SessionMeta {
  const { sessionId: id, cwd, model, agent, at, parentId, forkedAtTurn, importedFrom } = start;
  const first = events.find(event => event.type === 'turn.start');
  const meta: SessionMeta = {
    id, cwd, cwdHash: start.cwdHash, model, agent, title: start.title || (first && titleFromPrompt(first.prompt)) || 'Untitled session',
    createdAt: at, updatedAt: at, turns: 0, parentId, forkedAtTurn, importedFrom,
    costUsd: 0, inputTokens: 0, outputTokens: 0,
  };
  for (const event of events) {
    if (Date.parse(event.at) > Date.parse(meta.updatedAt)) meta.updatedAt = event.at;
    if (event.type === 'session.title') meta.title = event.title;
    if (event.type === 'turn.end') meta.turns++;
    if (event.type === 'usage') {
      meta.inputTokens += event.inputTokens;
      meta.outputTokens += event.outputTokens;
      meta.costUsd += event.costUsd ?? 0;
    }
  }
  return meta;
}

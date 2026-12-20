import { redact } from '../security/redact.ts';
import { environmentSecrets } from '../ledger.ts';

export type SubagentTag = { id: string; agent: string };
export type VerificationStatus = 'verified' | 'unverified' | 'stale' | 'failed';
export type VerificationRecord = { command: string; exitCode: number; candidateHash: string; candidateUnchanged: boolean; at: string };
type EventBase = { sessionId: string; at: string; turn: number; subagent?: SubagentTag };
type VerifyPayload = {
  target: string; done?: number; total?: number; verdict?: 'pass' | 'fail' | 'error'; receiptId?: string;
};

type Payloads = {
  'session.start': {
    cwd: string; cwdHash?: string; model: string; agent: string; mode: 'plan' | 'build' | 'auto';
    title?: string; parentId?: string; forkedAtTurn?: number;
  };
  'turn.start': { prompt: string; files?: string[] };
  'text.delta': { messageId: string; text: string };
  'reasoning.delta': { messageId: string; text: string };
  'message.end': { messageId: string; role: 'assistant'; text: string };
  'tool.call': { callId: string; tool: string; input: unknown; title?: string };
  'tool.approval': {
    callId: string; tool: string; decision: 'pending' | 'allow-once' | 'allow-session' | 'allow-always' | 'deny';
    reason?: string; rule?: string;
  };
  'tool.progress': { callId: string; text: string };
  'tool.result': {
    callId: string; ok: boolean; output: string; truncated?: boolean; durationMs: number; meta?: Record<string, unknown>;
  };
  'file.changed': { path: string; kind: 'added' | 'modified' | 'deleted'; additions: number; deletions: number };
  usage: {
    model: string; inputTokens: number; outputTokens: number; cacheReadTokens?: number; costUsd?: number;
    contextTokens?: number; contextWindow?: number;
  };
  'todo.update': { items: { id: string; text: string; status: 'pending' | 'active' | 'done' | 'cancelled' }[] };
  'session.title': { title: string };
  'session.compacted': { before: number; after: number; summarized: boolean };
  compaction: { beforeTokens: number; afterTokens: number; summary: string };
  snapshot: { ref: string; files: number };
  'verify.start': VerifyPayload;
  'verify.progress': VerifyPayload;
  'verify.end': VerifyPayload;
  'verify.record': VerificationRecord;
  'verify.status': { status: VerificationStatus; candidateHash?: string };
  'turn.end': { reason: 'done' | 'cancelled' | 'error' | 'max-turns' | 'approval-denied'; durationMs: number;
    verification?: VerificationStatus; candidateHash?: string };
  'scope.warning': { message: string };
  'review.verdict': { verdict: 'clear' | 'blocking' | 'unavailable'; message: string };
  error: { message: string; code?: string; retryable?: boolean };
  'session.end': { reason: string };
};

export type EventType = keyof Payloads;
export type EventPayload<K extends EventType> = Payloads[K];
type Events = { [K in EventType]: EventBase & { v: 1; type: K } & Payloads[K] };
export type AgentEvent = Events[EventType];

type Fields = Record<string, unknown>;
const isRecord = (value: unknown): value is Fields =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isString = (value: unknown) => typeof value === 'string';
const isBoolean = (value: unknown) => typeof value === 'boolean';
const optional = (value: unknown, check: (value: unknown) => boolean) => value === undefined || check(value);
const oneOf = (value: unknown, ...choices: string[]) => isString(value) && choices.includes(value);
const isIsoTime = (value: unknown) => isString(value)
  && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)
  && Number.isFinite(Date.parse(value));

const isDelta = (event: Fields) => isString(event.messageId) && isString(event.text);
const isTool = (event: Fields) => isString(event.callId) && isString(event.tool);
const isVerify = (event: Fields) => isString(event.target)
  && optional(event.done, Number.isFinite) && optional(event.total, Number.isFinite)
  && optional(event.verdict, value => oneOf(value, 'pass', 'fail', 'error')) && optional(event.receiptId, isString);
const isCandidateHash = (value: unknown) => isString(value) && /^[a-f0-9]{64}$/.test(value);
const isVerificationStatus = (value: unknown) => oneOf(value, 'verified', 'unverified', 'stale', 'failed');
const bindsCandidate = (status: unknown, hash: unknown) =>
  status !== undefined && status !== 'unverified' ? isCandidateHash(hash) : optional(hash, isCandidateHash);
const isTodo = (item: unknown) => isRecord(item) && isString(item.id) && isString(item.text)
  && oneOf(item.status, 'pending', 'active', 'done', 'cancelled');

const validators: Record<EventType, (event: Fields) => boolean> = {
  'session.start': event => isString(event.cwd) && optional(event.cwdHash, isString)
    && isString(event.model) && isString(event.agent)
    && oneOf(event.mode, 'plan', 'build', 'auto') && optional(event.title, isString)
    && optional(event.parentId, isString) && optional(event.forkedAtTurn, Number.isFinite),
  'turn.start': event => isString(event.prompt)
    && optional(event.files, value => Array.isArray(value) && Array.from(value).every(isString)),
  'text.delta': isDelta,
  'reasoning.delta': isDelta,
  'message.end': event => isDelta(event) && event.role === 'assistant',
  'tool.call': event => isTool(event) && Object.hasOwn(event, 'input') && optional(event.title, isString),
  'tool.approval': event => isTool(event)
    && oneOf(event.decision, 'pending', 'allow-once', 'allow-session', 'allow-always', 'deny')
    && optional(event.reason, isString) && optional(event.rule, isString),
  'tool.progress': event => isString(event.callId) && isString(event.text),
  'tool.result': event => isString(event.callId) && isBoolean(event.ok) && isString(event.output)
    && Number.isFinite(event.durationMs) && optional(event.truncated, isBoolean) && optional(event.meta, isRecord),
  'file.changed': event => isString(event.path) && oneOf(event.kind, 'added', 'modified', 'deleted')
    && Number.isFinite(event.additions) && Number.isFinite(event.deletions),
  usage: event => isString(event.model) && Number.isFinite(event.inputTokens) && Number.isFinite(event.outputTokens)
    && optional(event.cacheReadTokens, Number.isFinite) && optional(event.costUsd, Number.isFinite)
    && optional(event.contextTokens, Number.isFinite) && optional(event.contextWindow, Number.isFinite),
  'todo.update': event => Array.isArray(event.items) && Array.from(event.items).every(isTodo),
  'session.title': event => isString(event.title),
  'session.compacted': event => Number.isFinite(event.before) && Number.isFinite(event.after) && isBoolean(event.summarized),
  compaction: event => Number.isFinite(event.beforeTokens) && Number.isFinite(event.afterTokens)
    && isString(event.summary),
  snapshot: event => isString(event.ref) && Number.isFinite(event.files),
  'verify.start': isVerify,
  'verify.progress': isVerify,
  'verify.end': isVerify,
  'verify.record': event => isString(event.command) && Number.isInteger(event.exitCode)
    && isCandidateHash(event.candidateHash) && isBoolean(event.candidateUnchanged),
  'verify.status': event => isVerificationStatus(event.status) && bindsCandidate(event.status, event.candidateHash),
  'turn.end': event => oneOf(event.reason, 'done', 'cancelled', 'error', 'max-turns', 'approval-denied')
    && Number.isFinite(event.durationMs) && optional(event.verification, isVerificationStatus)
    && bindsCandidate(event.verification, event.candidateHash),
  'scope.warning': event => isString(event.message),
  'review.verdict': event => oneOf(event.verdict, 'clear', 'blocking', 'unavailable') && isString(event.message),
  error: event => isString(event.message) && optional(event.code, isString) && optional(event.retryable, isBoolean),
  'session.end': event => isString(event.reason),
};

export const EVENT_TYPES = Object.freeze(Object.keys(validators) as EventType[]);

export function isAgentEvent(value: unknown): value is AgentEvent {
  return isRecord(value) && value.v === 1 && isString(value.sessionId) && isIsoTime(value.at)
    && optional(value.subagent, tag => isRecord(tag) && isString(tag.id) && isString(tag.agent))
    && typeof value.turn === 'number' && Number.isInteger(value.turn) && value.turn >= 0
    && isString(value.type) && Object.hasOwn(validators, value.type) && validators[value.type as EventType](value);
}

export function makeEvent<K extends EventType>(type: K, base: EventBase, payload: NoInfer<Payloads[K]>): Events[K];
export function makeEvent(type: EventType, base: EventBase, payload: Payloads[EventType]): AgentEvent {
  return { ...payload, ...base, v: 1, type } as AgentEvent;
}

export function encodeEvent(event: AgentEvent, extraSecrets: string[] = []): string {
  const secrets = environmentSecrets().concat(extraSecrets);
  // Redact the serialized data, including strings produced by custom tool inputs.
  const data: unknown = JSON.parse(JSON.stringify(event));
  const json = JSON.stringify(redact(data, { secrets, legacy: true }));
  return `${json}\n`;
}

export function decodeEvents(text: string): { events: AgentEvent[]; errors: { line: number; message: string }[] } {
  const events: AgentEvent[] = [];
  const errors: { line: number; message: string }[] = [];
  const lines = text.split('\n');
  for (const [index, line] of lines.entries()) {
    const isLast = index === lines.length - 1;
    if (isLast && line === '') break;
    let value: unknown;
    try {
      value = JSON.parse(line);
    } catch {
      if (!isLast) errors.push({ line: index + 1, message: 'Invalid JSON' });
      continue;
    }
    if (isAgentEvent(value)) events.push(value);
    else errors.push({ line: index + 1, message: 'Invalid agent event' });
  }
  return { events, errors };
}

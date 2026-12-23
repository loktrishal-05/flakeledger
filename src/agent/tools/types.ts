import type { VerifyEmit } from '../verify.ts';
import type { SubagentTag } from '../events.ts';

export type ToolKind = 'read' | 'edit' | 'execute' | 'fetch' | 'mcp' | 'other';
export type FileChange = {
  path: string; kind: 'added' | 'modified' | 'deleted'; additions: number; deletions: number;
};
export type Question = { question: string; options?: string[]; multiple?: boolean };
export type Answer = string | string[] | undefined;
export type ToolContext = {
  recordEdit?: (path: string, before?: string, after?: string) => void;
  review?: (path: string, content: string) => Promise<boolean>;
  ask?: (q: Question) => Promise<Answer>;
  webfetch?: { allowPrivate?: boolean };
  allowRedirect?: (host: string) => boolean;
  inspectionOnly?: boolean;
  cwd: string; signal: AbortSignal; sessionId: string; progress?: (text: string, subagent?: SubagentTag) => void;
  sensitiveValues?: Set<string>;
  readDenied?: (path: string) => boolean;
  readFiles: Map<string, string>; env?: NodeJS.ProcessEnv;
  ledger?: { verify(): Promise<{ ok: boolean; events: number }>; recent(n: number): Promise<string[]> };
  emitVerify?: VerifyEmit;
};
export type ToolResult = {
  ok: boolean; output: string; truncated?: boolean; meta?: Record<string, unknown>; changes?: FileChange[];
};
export type JsonSchema = {
  type: 'object'; properties: Record<string, unknown>; required?: string[]; additionalProperties?: false;
};
export type Tool<I = any> = {
  name: string; description: string; kind: ToolKind; parameters: JsonSchema;
  readOnlyHint?: boolean;
  integrity?: { approved(): boolean; remember(): Promise<void>; description: string };
  validate(input: unknown): { ok: true; value: I } | { ok: false; error: string };
  target(input: I): string;
  targets?(input: I): string[];
  title(input: I): string;
  execute(input: I, ctx: ToolContext): Promise<ToolResult>;
};

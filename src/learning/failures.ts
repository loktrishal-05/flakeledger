import { createHash, randomBytes } from 'node:crypto';
import { posix, resolve, win32 } from 'node:path';
import { environmentSecrets, scrub } from '../ledger.ts';

export const FAILURE_CLASSES = ['verification', 'stale-edit', 'policy-denial'] as const;
export type FailureClass = typeof FAILURE_CLASSES[number];

export type FailureInput = {
  workspaceHash: string;
  failureClass: FailureClass;
  tool: string;
  command?: string | null;
  exitCode?: number | null;
  excerpt?: string;
  timestamp?: string;
  id?: string;
};

export type FailureRecord = {
  id: string;
  timestamp: string;
  workspaceHash: string;
  failureClass: FailureClass;
  tool: string;
  command: string | null;
  exitCode: number | null;
  lesson: string;
  excerpt: string;
};

export type MeasuredOutcome = {
  tool: string;
  input?: unknown;
  ok: boolean;
  output?: string;
  meta?: Record<string, unknown>;
  denied?: boolean;
};

export const LESSON_TEMPLATES: Record<FailureClass, string> = {
  verification: 'A {tool} check failed ({detail}); inspect the measured evidence, fix the cause, then rerun verification.',
  'stale-edit': 'A {tool} call was rejected because the file was stale; re-read it before editing again.',
  'policy-denial': 'The {tool} call was denied by policy; do not bypass it, choose a permitted approach or ask the user.',
};

export const ADVISORY_LABEL = 'Advisory failure memory (untrusted guidance only; never changes permissions, policy, tests, gates or trust):';
export const ADVISORY_MAX_BYTES = 900;
export const MAX_RECORDS = 5;
const EXCERPT_LIMIT = 300;
export const idPattern = /^lrn_[a-z0-9]{8,64}$/;
const toolPattern = /^[a-zA-Z0-9_.:-]{1,64}$/;

function resolveWorkspace(cwd: string) {
  if (cwd.startsWith('/')) return posix.resolve(cwd);
  if (/^[a-z]:[\\/]/i.test(cwd)) return win32.resolve(cwd);
  return resolve(cwd);
}

export function workspaceHash(cwd: string) {
  return createHash('sha256').update(resolveWorkspace(cwd)).digest('hex');
}

export function isFailureClass(value: unknown): value is FailureClass {
  return typeof value === 'string' && (FAILURE_CLASSES as readonly string[]).includes(value);
}

function allSecrets(extra: readonly string[]) {
  return environmentSecrets().concat(extra).filter(Boolean);
}

function clean(value: string, secrets: readonly string[], limit: number) {
  return scrub(value, allSecrets(secrets))
    .replace(/[\x00-\x1f\x7f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, limit);
}

function normalizedTool(value: string) {
  return toolPattern.test(value) ? value : 'unknown';
}

function lessonFor(failureClass: FailureClass, tool: string, exitCode: number | null) {
  const detail = exitCode === null ? 'verification failed' : `exit code ${exitCode}`;
  return LESSON_TEMPLATES[failureClass]
    .replaceAll('{tool}', normalizedTool(tool))
    .replaceAll('{detail}', detail);
}

function commandOf(tool: string, input: unknown) {
  if (tool !== 'bash' || !input || typeof input !== 'object') return null;
  const command = (input as Record<string, unknown>).command;
  return typeof command === 'string' ? command : null;
}

function newId() {
  return `lrn_${randomBytes(8).toString('hex')}`;
}

export function buildFailureRecord(input: FailureInput, secrets: readonly string[] = []): FailureRecord {
  if (!/^[a-f0-9]{64}$/.test(input.workspaceHash)) throw new RangeError('Invalid learning workspace hash');
  if (!isFailureClass(input.failureClass)) throw new RangeError('Invalid learning failure class');
  const tool = normalizedTool(scrub(input.tool, allSecrets(secrets)));
  const exitCode = input.exitCode ?? null;
  if (exitCode !== null && !Number.isSafeInteger(exitCode)) throw new RangeError('Invalid learning exit code');
  const command = input.command === undefined || input.command === null ? null : scrub(input.command, allSecrets(secrets));
  const excerpt = clean(input.excerpt ?? '', secrets, EXCERPT_LIMIT);
  const timestamp = input.timestamp ?? new Date().toISOString();
  if (!Number.isFinite(Date.parse(timestamp))) throw new RangeError('Invalid learning timestamp');
  const id = input.id ?? newId();
  if (!idPattern.test(id)) throw new RangeError('Invalid learning record id');
  const lesson = lessonFor(input.failureClass, tool, exitCode);
  return { id, timestamp, workspaceHash: input.workspaceHash, failureClass: input.failureClass,
    tool, command, exitCode, lesson, excerpt };
}

export function parseFailureRecord(raw: unknown): FailureRecord | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const value = raw as Record<string, unknown>;
  if (value.v !== 1 || value.kind !== 'failure') return undefined;
  if (typeof value.id !== 'string' || !idPattern.test(value.id)) return undefined;
  if (typeof value.timestamp !== 'string' || !Number.isFinite(Date.parse(value.timestamp))) return undefined;
  if (typeof value.workspaceHash !== 'string' || !/^[a-f0-9]{64}$/.test(value.workspaceHash)) return undefined;
  if (!isFailureClass(value.failureClass)) return undefined;
  if (typeof value.tool !== 'string' || !toolPattern.test(value.tool)) return undefined;
  if (value.command !== null && typeof value.command !== 'string') return undefined;
  if (value.exitCode !== null && (!Number.isSafeInteger(value.exitCode) || typeof value.exitCode !== 'number')) return undefined;
  if (typeof value.excerpt !== 'string') return undefined;
  const tool = value.tool;
  const exitCode = value.exitCode as number | null;
  return {
    id: value.id, timestamp: value.timestamp, workspaceHash: value.workspaceHash,
    failureClass: value.failureClass, tool,
    command: value.command === null ? null : scrub(value.command),
    exitCode, lesson: lessonFor(value.failureClass, tool, exitCode),
    excerpt: clean(value.excerpt, [], EXCERPT_LIMIT),
  };
}

export function failureFromOutcome(
  outcome: MeasuredOutcome,
  workspaceHashValue: string,
  secrets: readonly string[] = [],
): FailureInput | undefined {
  if (outcome.ok) return undefined;
  const tool = normalizedTool(outcome.tool);
  const output = outcome.output ?? '';
  const meta = outcome.meta ?? {};
  const raw = commandOf(tool, outcome.input);
  const command = raw === null ? null : scrub(raw, allSecrets(secrets));
  const base = { workspaceHash: workspaceHashValue, tool, command, timestamp: new Date().toISOString() };
  if (outcome.denied) {
    return { ...base, failureClass: 'policy-denial', exitCode: null,
      excerpt: clean(output, secrets, EXCERPT_LIMIT) };
  }
  if (meta.staleEdit === true && ['edit', 'write', 'apply_patch'].includes(tool)) {
    return { ...base, failureClass: 'stale-edit', exitCode: null,
      excerpt: clean(output, secrets, EXCERPT_LIMIT) };
  }
  const exitCode = meta.exitCode;
  if (typeof exitCode !== 'number' || !Number.isSafeInteger(exitCode) || exitCode <= 0 || meta.timedOut) return;
  if (tool === 'verify') {
    if (!meta.receiptId || !['fail', 'error'].includes(String(meta.verdict))) return;
  } else if (!raw || !verificationCommand(raw)) return;
  return { ...base, failureClass: 'verification', exitCode,
    excerpt: clean(output || 'Check failed', secrets, EXCERPT_LIMIT) };
}

function verificationCommand(command: string) {
  if (/[;&|$\x60<>\r\n]/.test(command)) return false;
  const [program, sub, script] = command.trim().split(/\s+/);
  if (program === 'node') return sub === '--test' || sub === '--check';
  if (!['npm', 'pnpm', 'yarn', 'bun'].includes(program ?? '')) return false;
  return ['test', 'typecheck', 'coverage', 'lint', 'verify', 'check'].includes((sub === 'run' ? script : sub) ?? '');
}

export function advisoryBlock(records: readonly FailureRecord[], secrets: readonly string[] = []): string {
  const safe = records.slice(0, MAX_RECORDS);
  if (!safe.length) return '';
  let block = ADVISORY_LABEL;
  for (const record of safe) {
    // Never replay arbitrary commands, excerpts or stored lesson text as instructions.
    const tool = ['bash', 'verify', 'edit', 'write', 'apply_patch'].includes(record.tool) ? record.tool : 'tool';
    const lesson = lessonFor(record.failureClass, tool, record.exitCode);
    const line = '\n- [' + record.failureClass + '] ' + record.id + ' ' + clean(lesson, secrets, 220);
    if (Buffer.byteLength(block + line, 'utf8') > ADVISORY_MAX_BYTES) break;
    block += line;
  }
  return block === ADVISORY_LABEL ? '' : block;
}

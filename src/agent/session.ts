import { captureScope, ScopeGuard } from './guards.ts';
import { classifyCommand } from '../security/command.ts';
import { withToolCorrections } from './tool-corrections.ts';
import { isTirion } from './providers/tirion.ts';
import { addAbortListener } from 'node:events';
import { resolve } from 'node:path';
import {
  agent, createOmega, streamRun, tool, type JsonObject, type Message, type ModelProvider, type ModelStreamEvent,
  type RunOutput, type RunStreamEvent, type ToolApprovalRequest,
} from '@future-agi/omega-core';
import { compactHistory, estimate, generateTitle, pruneToolOutputs, shouldCompact } from './compact.ts';
import { redact } from '../security/redact.ts';
import { environmentSecrets, scrub } from '../ledger.ts';
import { buildFailureRecord, failureFromOutcome, workspaceHash, type FailureInput, type MeasuredOutcome } from '../learning/failures.ts';
import type { SessionStore } from '../session/store.ts';
import { EventBus } from './event-bus.ts';
import { CompletionEvidence } from './completion.ts';
import type { FlakeConfig } from '../config/schema.ts';
import { McpManager } from './mcp.ts';
import { makeEvent, type EventPayload, type EventType, type SubagentTag, type VerificationRecord } from './events.ts';
import { evaluate, failClosed, GrantStore, restrictMode, type Mode, type Rule } from './permissions.ts';
import type { AgentDefinition } from './prompt/agents.ts';
import { reviewVerdict, turnReviewer } from './review.ts';
import { task } from './tools/task.ts';
import { todoStore } from './tools/todo.ts';
import { bash } from './tools/bash.ts';
import type { ToolRegistry } from './tools/registry.ts';
import type { Tool, ToolContext } from './tools/types.ts';
import { relativeLabel, resolveInside } from './tools/util.ts';

export type ApprovalRequest = {
  callId: string; tool: string; input: unknown; target: string; title: string; reason: string;
};
type Choice = Exclude<EventPayload<'tool.approval'>['decision'], 'pending'>;
export type SessionOptions = {
  ceiling?: Mode; inspectionOnly?: boolean;
  sessionId: string; cwd: string; model: ModelProvider; modelRef: string; registry: ToolRegistry;
  bus: EventBus; mode: Mode; configRules: Rule[]; interactive: boolean; systemPrompt: string;
  env?: NodeJS.ProcessEnv;
  learningEnabled?: boolean;
  ask?: ToolContext['ask']; webfetch?: ToolContext['webfetch'];
  headless?: boolean;
  maxTurns?: number; approve?: (req: ApprovalRequest) => Promise<Choice>; contextWindow?: number;
  lean?: FlakeConfig['lean'];
  review?: { enabled: boolean };
  compaction?: { auto?: boolean; threshold?: number };
  onMasked?: () => void;
  onTitle?: (title: string) => void;
  pricing?: { inputCostPerMTok?: number; outputCostPerMTok?: number };
  store?: Pick<SessionStore, 'verify' | 'load'> & Partial<Pick<SessionStore, 'dataDir'>>;
  evidenceDataDir?: string;
  mcp?: FlakeConfig['mcp'];
  agents?: readonly AgentDefinition[];
  resolveModel?: (ref: string) => ModelOptions;
};
type ModelOptions = Pick<SessionOptions, 'model' | 'modelRef' | 'pricing' | 'contextWindow'>;
export type TurnResult = Pick<EventPayload<'turn.end'>, 'reason' | 'verification' | 'candidateHash'> & { text: string };
type TurnOptions = {
  agent?: string;
  override?: Partial<Pick<SessionOptions, 'model' | 'modelRef' | 'pricing' | 'contextWindow' | 'mode'>>;
  files?: string[]; signal?: AbortSignal;
};
type Emit = <K extends EventType>(type: K, payload: EventPayload<K>, subagent?: SubagentTag) => void;
type Approval = { approved: boolean; reason?: string };
type Run = {
  options: SessionOptions & { agentName?: string }; ctx: ToolContext; emit: Emit; grants: GrantStore;
  scope?: ScopeGuard; evidence?: CompletionEvidence;
  measure: (outcome: MeasuredOutcome, verification?: VerificationRecord) => void;
};

async function scopeSnapshot(ctx: ToolContext, emit: Emit) {
  try {
    return await captureScope(ctx);
  } catch {
    if (!ctx.signal.aborted) emit('scope.warning', { message: 'Lean change warning: shell scope capture unavailable.' });
  }
}

function denial(run: Run, request: { tool: string; input?: unknown }, reason: string): Approval {
  run.measure({ tool: request.tool, input: request.input, ok: false, output: reason, denied: true });
  return { approved: false, reason };
}

function omegaTool(entry: Tool, run: Run) {
  const { options, ctx, emit, scope, evidence } = run;
  const { name, description, parameters: inputSchema, kind, readOnlyHint } = entry;
  return tool({
    name, description, inputSchema: inputSchema as JsonObject, annotations: { approval: { mode: 'always' } },
    mutating: kind === 'edit' || kind === 'execute' || kind === 'mcp',
    // Omega adds a transport callId, not part of the tool's validated arguments.
    async execute({ callId, ...input }: JsonObject, context) {
      const before = scope && (kind === 'execute' || kind === 'mcp' && !readOnlyHint)
        ? await scopeSnapshot(ctx, emit) : undefined;
      const attempt = entry === bash && typeof input.command === 'string' ? await evidence?.begin(input.command) : undefined;
      const result = await options.registry.run(name, input, {
        ...ctx, signal: context.signal ?? ctx.signal,
        progress: (text, subagent) => emit('tool.progress', { callId: context.toolCallId ?? String(callId), text }, subagent),
      });
      evidence?.observeChanges(result.changes ?? []);
      if (name !== 'bash') run.measure({ tool: name, input, ok: result.ok, output: result.output, meta: result.meta });
      for (const change of result.changes ?? []) emit('file.changed', change);
      if (before && scope && !ctx.signal.aborted) {
        const after = await scopeSnapshot(ctx, emit);
        if (after) for (const change of scope.recordSnapshots(before, after)) emit('file.changed', change);
      }
      if (attempt && evidence && typeof result.meta?.exitCode === 'number') {
        const record = await evidence.finish(attempt, result.meta.exitCode);
        emit('verify.record', record);
        run.measure({ tool: name, ok: result.ok, output: result.output }, record);
      }
      const output = scrub(result.output, environmentSecrets(options.env).concat(environmentSecrets()));
      if (!result.ok) throw new Error(output);
      const items = name === 'todo' && todoStore.get(ctx.sessionId);
      if (items) emit('todo.update', { items });
      return kind === 'mcp' ? '[Untrusted MCP data]\n' + output : output;
    },
  });
}

async function ask(run: Run, request: ApprovalRequest): Promise<Choice> {
  const { signal } = run.ctx;
  signal.throwIfAborted();
  const { approve } = run.options;
  if (!approve) return 'deny';
  const cancelled = Promise.withResolvers<never>();
  const subscription = addAbortListener(signal, () => cancelled.reject(signal.reason));
  try {
    return await Promise.race([approve(request), cancelled.promise]);
  } finally {
    subscription[Symbol.dispose]();
  }
}

async function authorize(run: Run, { callId, toolName: tool, arguments: input }:
  Pick<ToolApprovalRequest, 'callId' | 'toolName' | 'arguments'>): Promise<Approval> {
  const { options, grants } = run;
  const { registry, mode, configRules, interactive } = options;
  const entry = registry.get(tool);
  const request = { callId, tool, input };
  if (!entry) return { approved: false, reason: 'Unknown tool' };
  const parsed = entry.validate(input);
  if (!parsed.ok) return { approved: false, reason: parsed.error };
  const { kind } = entry;
  if (options.inspectionOnly && kind !== 'read') return denial(run, request, 'workspace is inspection-only');
  if (mode === 'plan' && kind === 'edit') return denial(run, request, 'plan mode is read-only');
  const targets = entry.targets?.(parsed.value) ?? [entry.target(parsed.value)];
  const rules = [...grants.toSessionGrants(), ...grants.toConfigRules()];
  for (const target of targets) {
    // A literal target containing glob characters must not grant access to other targets.
    const sessionGrants = rules.filter(rule => rule.tool === tool && rule.pattern === target);
    let { action, reason } = failClosed(evaluate({ root: run.ctx.cwd, tool, kind, target, mode, configRules, sessionGrants, readOnlyHint: entry.readOnlyHint }), interactive);
    let title = entry.title(parsed.value);
    if (tool === 'bash') {
      const policy = classifyCommand(target, run.ctx.cwd);
      title = JSON.stringify(policy);
      const alreadyDenied = action === 'deny';
      if (!alreadyDenied) {
        if (policy.classification === 'restricted' || policy.classification === 'unknown') {
          action = mode === 'build' && !options.headless && interactive ? 'ask' : 'deny';
        } else if (policy.classification === 'build') action = interactive ? 'ask' : 'deny';
      }
      const permissionReason = alreadyDenied || reason.startsWith('config rule') ? reason + '; ' : '';
      reason = (action === 'deny' ? 'Approval denied: ' : '') + permissionReason + policy.reason;
      if (action !== 'ask') run.emit('tool.approval', { callId, tool, reason, decision: action === 'deny' ? 'deny' : 'allow-once' });
    }
    if (action === 'deny') return denial(run, request, reason);
    if (action === 'ask') {
      const answer = await confirmTool(run, { callId, tool, target, input: structuredClone(input), title, reason });
      if (!answer.approved) return answer;
    }
  }
  if (entry.integrity && !entry.integrity.approved()) {
    if (!interactive || options.headless) return denial(run, request, 'MCP integrity approval required');
    const answer = await confirmTool(run, {
      callId, tool, target: entry.target(parsed.value), input: entry.integrity.description,
      title: 'Approve MCP tool catalog', reason: 'New or changed MCP tool catalog',
    }, false);
    if (!answer.approved) return answer;
    await entry.integrity.remember();
  }
  return { approved: true };
}

async function confirmTool(run: Run, request: ApprovalRequest, remember = true): Promise<Approval> {
  const { grants, emit } = run;
  const { callId, tool, target, reason } = request;
  emit('tool.approval', { callId, tool, reason, decision: 'pending' });
  const choice = await ask(run, request);
  run.ctx.signal.throwIfAborted();
  if (remember && (choice === 'allow-session' || choice === 'allow-always')) {
    grants.grant({ tool, pattern: target, action: 'allow' }, choice === 'allow-session' ? 'session' : 'always');
  }
  emit('tool.approval', { callId, tool, reason, decision: choice });
  return choice === 'allow-once' || choice === 'allow-session' || choice === 'allow-always'
    ? { approved: true } : denial(run, request, 'Approval denied');
}

async function verifyCommand(run: Run, args: string): Promise<TurnResult> {
  const { registry } = run.options;
  const start = performance.now();
  let input: JsonObject;
  try {
    input = JSON.parse(args);
  } catch {
    throw new Error('Usage: /verify {"file":"path.test.ts","failingSeeds":[1,3],"passingSeeds":[2,4]}');
  }
  const callId = crypto.randomUUID();
  const tool = 'verify';
  run.emit('tool.call', { callId, tool, input });
  const approval = await authorize(run, { callId, toolName: tool, arguments: input });
  const result: { ok: boolean; output: string; meta?: Record<string, unknown> } = approval.approved
    ? await registry.run(tool, input, run.ctx)
    : { ok: false, output: approval.reason ?? 'Approval denied' };
  if (approval.approved) {
    run.measure({ tool, input, ok: result.ok, output: result.output, meta: result.meta });
  }
  const text = scrub(result.output);
  run.emit('tool.result', { callId, ok: result.ok, output: text.slice(0, 4000), truncated: text.length > 4000,
    durationMs: performance.now() - start });
  run.emit('message.end', { messageId: crypto.randomUUID(), role: 'assistant', text });
  if (run.ctx.signal.aborted) return { reason: 'cancelled', text };
  if (!approval.approved) return { reason: 'approval-denied', text };
  return { reason: result.ok ? 'done' : 'error', text };
}

async function attach(run: Run, files: string[], prompt: string) {
  const blocks: string[] = [];
  for (const file of files) {
    const { cwd } = run.ctx;
    const path = relativeLabel(cwd, resolveInside(cwd, file));
    const permission = await authorize(run, { callId: 'attachment', toolName: 'read', arguments: { path: file } });
    if (!permission.approved) throw new Error(permission.reason);
    const result = await run.options.registry.run('read', { path }, run.ctx);
    if (!result.ok) throw new Error(scrub(result.output));
    const bytes = Buffer.from(result.output);
    const body = new TextDecoder().decode(bytes.subarray(0, 50_000), { stream: bytes.length > 50_000 });
    const fence = '`'.repeat(Math.max(3, ...Array.from(body.matchAll(/`+/g), m => m[0].length + 1)));
    blocks.push(`${fence}${path}\n${body}\n${fence}`);
  }
  const input = [...blocks, prompt].join('\n\n');
  const safe = redact(input, { providersOnly: true });
  if (safe !== input) run.options.onMasked?.();
  return safe;
}

function usage({ modelRef: model, pricing, contextWindow }: SessionOptions, output: RunOutput, contextTokens?: number) {
  const { inputTokens = 0, outputTokens = 0, cacheReadInputTokens: cacheReadTokens } = output.usage ?? {};
  const costUsd = pricing && (inputTokens * (pricing.inputCostPerMTok ?? 0)
    + outputTokens * (pricing.outputCostPerMTok ?? 0)) / 1_000_000;
  return { model, inputTokens, outputTokens, cacheReadTokens, contextTokens, contextWindow, costUsd };
}

function presentTool(run: Run, starts: Map<string, number>, item: Extract<RunStreamEvent, { channel: 'tool' }>) {
  if (item.kind === 'call') {
    const { id: callId, name: tool, arguments: input } = item.call;
    starts.set(callId, performance.now());
    const entry = run.options.registry.get(tool);
    const parsed = entry?.validate(input);
    const title = parsed?.ok ? entry?.title(parsed.value) : tool;
    run.emit('tool.call', { callId, tool, input: structuredClone(input), title });
  } else if (item.kind === 'result') {
    const { id: callId, ok, content, error } = item.result;
    const output = error ?? (typeof content === 'string' ? content : JSON.stringify(content));
    const start = starts.get(callId);
    const durationMs = start === undefined ? 0 : performance.now() - start;
    run.emit('tool.result', { callId, ok, output: output.slice(0, 4000), truncated: output.length > 4000, durationMs });
  }
}

function textOf(content: Message['content']) {
  return typeof content === 'string' ? content : content.map(p => p.type === 'text' ? p.text : '').join('');
}

function messageStream(emit: Emit) {
  let messageId = crypto.randomUUID();
  let contextTokens: number | undefined;
  // A provider may split a credential at any byte boundary.
  const fragments: string[] = [];
  let privateBlock = false;
  let channel: 'text.delta' | 'reasoning.delta' = 'text.delta';
  function flush() {
    if (!fragments.length) return;
    emit(channel, { messageId, text: scrub(fragments.join('')) });
    fragments.length = 0;
    privateBlock = false;
  }
  return {
    accept({ kind, content, response }: ModelStreamEvent) {
      // Deltas are provisional. Only the surviving draft gets a matching message.end.
      const next = kind === 'model.stream.reasoning' ? 'reasoning.delta' : 'text.delta';
      if (channel !== next || kind === 'model.stream.completed' || kind === 'model.stream.retracted') flush();
      channel = next;
      if (kind === 'model.stream.retracted') messageId = crypto.randomUUID();
      if (kind === 'model.stream.completed') contextTokens = response?.usage?.inputTokens;
      if (kind !== 'model.stream.delta' && kind !== 'model.stream.reasoning') return;
      const text = textOf(content ?? '');
      if (text) fragments.push(text);
      if (!privateBlock && text.endsWith('\n')) {
        privateBlock = fragments.join('').includes('-----BEGIN');
        if (!privateBlock) flush();
      }
    },
    finish(text: string) {
      flush();
      emit('message.end', { messageId, role: 'assistant', text });
      return contextTokens;
    },
  };
}

function conversation(messages: readonly Message[]) {
  return messages.slice(messages[0]?.role === 'system' ? 1 : 0).map(message =>
    message.role === 'assistant' ? redact(message, { providersOnly: true }) : message);
}

function agentTools(registry: ToolRegistry, mode: Mode, allowed: AgentDefinition['tools']) {
  return registry.select(({ name, kind }) => (allowed === 'all' || allowed.includes(name))
    && (mode !== 'plan' || kind === 'read' || ['task', 'todo', 'webfetch'].includes(name)));
}

function agentModel(options: SessionOptions, ref?: string) {
  if (!ref) return undefined;
  if (!options.resolveModel) throw new Error('No model resolver configured for custom agents');
  return options.resolveModel(ref);
}

export class AgentSession {
  #options: SessionOptions;
  #history: Message[] = [];
  #sensitiveValues = new Set<string>();
  #readFiles = new Map<string, string>();
  #grants = new GrantStore();
  #turn = 0;
  #subagent?: SubagentTag;
  #scope?: ScopeGuard;
  #activeTasks = 0;
  #totals = { inputTokens: 0, outputTokens: 0, costUsd: 0 };
  #measured: FailureInput[] = [];
  #mcp?: McpManager;
  #mcpSignal = new AbortController();

  constructor(options: SessionOptions, resume?: { history: Message[]; turn: number }) {
    this.#options = { ...options };
    if (options.mcp) {
      const { cwd, registry } = options;
      this.#mcp = new McpManager({ config: options.mcp, cwd, env: options.env ?? process.env,
        reserved: registry.list().map(t => t.name) });
      this.#connectMcp(registry);
    }
    if (resume) {
      this.#turn = resume.turn;
      this.#history = structuredClone(resume.history);
    }
  }

  #connectMcp(registry: SessionOptions['registry']) {
    void this.#mcp!.connectAll(this.#mcpSignal.signal, tools => {
      for (const entry of tools) registry.register(entry);
    });
  }

  history() { return structuredClone(this.#history); }
  takeLearningFailures() { return this.#measured.splice(0); }
  getMcpStatus() { return this.#mcp?.status() ?? []; }
  async close() {
    this.#mcpSignal.abort();
    await this.#mcp?.closeAll();
  }
  usageTotals() { return { ...this.#totals }; }
  setReview(enabled: boolean) { this.#options.review = { enabled }; }
  setMode(mode: Mode, systemPrompt = this.#options.systemPrompt) {
    this.#options.mode = restrictMode(mode, this.#options.ceiling ?? mode);
    this.#options.systemPrompt = systemPrompt;
  }
  setModel(model: ModelProvider, ref: string, info?: Pick<SessionOptions, 'pricing' | 'contextWindow'>) {
    if (info) {
      this.#options.pricing = info.pricing;
      this.#options.contextWindow = info.contextWindow;
    }
    this.#options.model = model;
    this.#options.modelRef = ref;
  }

  #contextTokens?: number;

  #overLimit(contextTokens: number) {
    const { contextWindow, compaction } = this.#options;
    return shouldCompact({ contextTokens, contextWindow, threshold: compaction?.threshold });
  }

  async compact(signal?: AbortSignal) {
    const { model, bus, sessionId } = this.#options;
    const before = estimate(this.#history);
    const pruned = pruneToolOutputs(this.#history);
    const result = !isTirion(model) && this.#overLimit(estimate(pruned))
      ? await compactHistory({ model, history: pruned, signal }) : undefined;
    const summarized = !!result && result.after < result.before;
    this.#history = summarized ? result.history : pruned;
    const after = estimate(this.#history);
    this.#contextTokens = after;
    bus.emit(makeEvent('session.compacted', { sessionId, turn: this.#turn, at: new Date().toISOString() },
      { before, after, summarized }));
  }

  async turn(prompt: string, { agent: agentName, override, files = [], signal = new AbortController().signal }: TurnOptions = {}): Promise<TurnResult> {
    const options = { ...this.#options, ...override, agentName };
    options.mode = restrictMode(options.mode, options.ceiling ?? options.mode);
    const { sessionId, cwd, bus, store } = options;
    const turn = ++this.#turn;
    const start = performance.now();
    const secrets = [...new Set(environmentSecrets(options.env).concat(environmentSecrets()))];
    const emit: Emit = (type, payload, subagent = this.#subagent) => {
      const safe = redact(payload, { secrets, legacy: true });
      bus.emit(makeEvent(type,
        { sessionId, turn, at: 'at' in safe ? safe.at : new Date().toISOString(), ...(subagent && { subagent }) }, safe));
    };
    const ledger = store && {
      verify: () => store.verify(sessionId),
      async recent(n: number) {
        const { events } = await store.load(sessionId);
        return events.slice(-n).map(event => `#${event.seq} turn ${event.turn} ${event.type}`);
      },
    };
    const scope = this.#subagent ? this.#scope : new ScopeGuard();
    const ctx: ToolContext & Pick<SessionOptions, 'inspectionOnly'> = {
      sessionId, cwd, signal, inspectionOnly: options.inspectionOnly,
      // A search is approved for its folder, so check each file it opens against the read rules.
      readDenied: path => ['read', 'grep'].some(tool => evaluate({ root: cwd, tool, kind: 'read', target: path,
        mode: options.mode, configRules: options.configRules }).action === 'deny'),
      readFiles: this.#readFiles, sensitiveValues: this.#sensitiveValues, ledger, emitVerify: emit, env: options.env,
      recordEdit: scope && ((path, before, after) => scope.record(path, before, after)),
      ask: options.ask, webfetch: options.webfetch,
      allowRedirect: target => evaluate({ tool: 'webfetch', kind: 'fetch', target,
        mode: options.mode, configRules: options.configRules }).action === 'allow',
    };
    const run: Run = {
      options, ctx, emit, grants: this.#grants, scope,
      measure: (outcome, verification) => {
        if (outcome.ok || options.learningEnabled === false) return;
        try {
          const workspace = workspaceHash(options.cwd);
          const secrets = environmentSecrets(options.env).concat([...this.#sensitiveValues]);
          const failure = verification
            ? verification.exitCode > 0 && buildFailureRecord({ workspaceHash: workspace,
              failureClass: 'verification', tool: outcome.tool, command: verification.command,
              exitCode: verification.exitCode, timestamp: verification.at, excerpt: outcome.output }, secrets)
            : failureFromOutcome(outcome, workspace, secrets);
          if (failure) this.#measured.push(failure);
        } catch {
          // Skip unredactable data without changing the tool result.
        }
      },
    };
    if (options.interactive && !options.headless) {
      ctx.review = async (target, content) => (await confirmTool(run, {
        callId: 'dependency-review', tool: 'write', target, input: { path: target, content },
        title: 'Review dependency or installation changes in ' + target,
        reason: 'Dependency, registry or lifecycle changes require explicit approval',
      }, false)).approved;
    }
    emit('turn.start', { prompt, files: [...files] });
    let result: TurnResult;
    let areas: string[] = [];
    try {
      signal.throwIfAborted();
      if (options.agents) this.#selectAgent(run, !!override?.model);
      const command = !this.#subagent && prompt.trim().match(/^\/verify(?:\s|$)/);
      if (command) {
        result = await verifyCommand(run, prompt.trim().slice(command[0].length));
        this.#history.push({ role: 'user', content: redact(prompt, { providersOnly: true }) }, { role: 'assistant', content: result.text });
      } else {
        if (!options.inspectionOnly && (options.mode !== 'plan' || options.registry.list().some(entry => entry.kind === 'execute'))) {
          const data = options.evidenceDataDir ?? options.store?.dataDir;
          const excluded = data ? ['sessions', '.session-locks', 'snapshots', 'project-grants', 'prompt-history.jsonl', 'prompt-stash.jsonl']
            .map(path => resolve(data, path)) : [];
          run.evidence = await CompletionEvidence.start(ctx, excluded);
        }
        const input = await attach(run, files, prompt);
        areas = files.map(file => relativeLabel(cwd, resolveInside(cwd, file)));
        result = await this.#run(run, input);
      }
    } catch (error) {
      if (!signal.aborted) emit('error', { message: scrub(error instanceof Error ? error.message : String(error)) });
      result = { reason: signal.aborted ? 'cancelled' : 'error', text: '' };
    }
    if (!this.#subagent) {
      if (options.review?.enabled && result.reason === 'done' && !signal.aborted) {
        result = await this.#reviewChanges(run, prompt, result);
      }
      // Review corrections are subject to the same scope and verification checks as initial edits.
      result = await this.#reviewScope(run, areas, result);
      result = await this.#complete(run, result);
      if (result.verification) result.text += `\n\nVerification: ${result.verification}.`;
    }
    const { reason, verification, candidateHash } = result;
    emit('turn.end', { reason, durationMs: performance.now() - start, verification, candidateHash });
    if (result.reason === 'done' || result.reason === 'max-turns') {
      if (options.compaction?.auto !== false && this.#overLimit(this.#contextTokens ?? estimate(this.#history))) {
        try {
          await this.compact(signal);
        } catch (error) {
          emit('error', { message: scrub(String(error)) });
        }
      }
      if (turn === 1 && options.onTitle && !isTirion(options.model)) void generateTitle(options.model, redact(prompt, { providersOnly: true })).then(options.onTitle);
    }
    return result;
  }

  async #reviewChanges(run: Run, prompt: string, result: TurnResult): Promise<TurnResult> {
    const { scope, ctx, emit, options } = run;
    try {
      const diff = scope?.diff();
      if (!diff) return result;
      const input = scrub(`Task:\n${prompt}\nFinal turn diff:\n${diff}`, environmentSecrets(options.env));
      const response = await this.#delegate(run, { agent: turnReviewer.id, prompt: input.slice(0, 100_000) }, ctx, turnReviewer);
      const verdict = reviewVerdict(scrub(response.output, environmentSecrets(options.env)));
      emit('review.verdict', { verdict: verdict.verdict, message: verdict.findings });
      if (verdict.verdict === 'blocking' && !ctx.signal.aborted) {
        try {
          const correction = await this.#run(run, `Advisory reviewer findings. Evaluate and correct concrete issues within the original task:\n${verdict.findings}`);
          if (correction.reason === 'done') result = { ...result, text: correction.text };
        } catch {
          if (!ctx.signal.aborted) emit('error', { message: 'Reviewer correction did not complete.' });
        }
        if (ctx.signal.aborted) return { ...result, reason: 'cancelled' };
      }
    } catch {
      if (ctx.signal.aborted) return { ...result, reason: 'cancelled' };
      emit('review.verdict', { verdict: 'unavailable', message: 'Review did not complete.' });
    }
    return result;
  }

  async #reviewScope(run: Run, areas: string[], result: TurnResult): Promise<TurnResult> {
    const { scope, emit, ctx, options } = run;
    let warning: string | undefined;
    try {
      warning = scope?.assess(options.lean, areas);
    } catch {
      emit('scope.warning', { message: 'Lean change warning: scope assessment unavailable.' });
    }
    if (!warning) return result;
    const message = scrub(warning);
    emit('scope.warning', { message });
    if (result.reason !== 'done' || ctx.signal.aborted) return result;
    try {
      const correction = await this.#run(run, message);
      return correction.reason === 'done' ? { ...result, text: correction.text } : result;
    } catch {
      if (ctx.signal.aborted) return { reason: 'cancelled', text: result.text };
      emit('scope.warning', { message: 'Lean change correction did not complete.' });
      return result;
    }
  }

  async #complete(run: Run, result: TurnResult): Promise<TurnResult> {
    const { evidence, emit, ctx } = run;
    if (!evidence) return result;
    let state = await evidence.status();
    if (!state) return result;
    const correct = !!state.candidateHash && state.status !== 'verified' && !ctx.signal.aborted
      && (result.reason === 'done' || result.reason === 'max-turns');
    const initial = correct ? { ...state, status: 'unverified' as const } : state;
    emit('verify.status', initial);
    if (correct) {
      try {
        const correction = await this.#run(run, 'Verification for the current candidate is missing, stale, or failed. Run the project\'s tests or typecheck as standalone commands using the shell tool, then summarize the observed result.');
        if (correction.reason === 'done') result = { ...result, text: correction.text };
      } catch (error) {
        if (!ctx.signal.aborted) emit('error', { message: scrub(`Verification correction: ${String(error)}`), retryable: true });
      }
      if (ctx.signal.aborted) result = { ...result, reason: 'cancelled' };
      const current = await evidence.status();
      if (!current) return result;
      if (current.status !== initial.status || current.candidateHash !== initial.candidateHash) emit('verify.status', current);
      state = current;
    }
    return { ...result, verification: state.status, candidateHash: state.candidateHash };
  }

  #selectAgent(run: Run, explicitModel: boolean) {
    const { options } = run;
    const selected = options.agents?.find(entry => entry.id === (options.agentName ?? 'build') && entry.scope !== 'subagent');
    if (!selected) throw new Error('Unknown primary agent');
    const { id, model, mode, tools, prompt } = selected;
    options.agentName = id;
    if (id !== 'build') options.mode = restrictMode(options.mode, mode);
    if (!explicitModel && model !== options.modelRef) Object.assign(options, agentModel(options, model));
    options.systemPrompt = prompt ?? options.systemPrompt;
    const registry = options.registry.select(entry => entry.name !== 'task');
    registry.register(task((input, context) => this.#delegate(run, input, context)));
    options.registry = agentTools(registry, options.mode, tools);
  }

  async #delegate(parent: Run, { agent: id, prompt }: { agent: string; prompt: string }, ctx: ToolContext, builtIn?: AgentDefinition) {
    const { options, grants } = parent;
    const selected = builtIn ?? options.agents?.find(entry => entry.id === id && entry.scope !== 'primary');
    if (!selected) throw new Error('Unknown subagent');
    if (this.#activeTasks >= 4) throw new Error('Maximum of 4 concurrent subagents reached');
    const signal = AbortSignal.any([parent.ctx.signal, ctx.signal]);
    signal.throwIfAborted();
    this.#activeTasks++;
    const bus = new EventBus();
    const sessionId = crypto.randomUUID();
    try {
      const subagent = { id: sessionId, agent: id };
      const mode = restrictMode(options.mode, selected.mode);
      const registry = agentTools(options.registry, mode, selected.tools).select(entry => entry.name !== 'task');
      const child = new AgentSession({
        ...options, ...agentModel(options, selected.model),
        sessionId, bus, registry, mode, agents: undefined, onTitle: undefined, store: undefined,
        evidenceDataDir: options.evidenceDataDir ?? options.store?.dataDir,
        mcp: undefined, review: undefined,
        compaction: { auto: false }, systemPrompt: selected.prompt ?? this.#options.systemPrompt,
        approve: options.approve && (request => options.approve!({
          ...request, callId: `${sessionId}:${request.callId}`, title: `${id}: ${request.title}`,
        })),
      });
      child.#subagent = subagent;
      child.#scope = parent.scope;
      child.#grants = grants;
      child.#sensitiveValues = this.#sensitiveValues;
      child.#measured = this.#measured;
      bus.on(event => {
        if (event.type === 'tool.call') ctx.progress?.(`${id}: ${event.tool}`, event.subagent);
        if (event.type === 'file.changed') {
          parent.evidence?.observeChanges([event]);
          parent.emit('file.changed', event, event.subagent);
        }
        if (event.type === 'scope.warning') parent.emit('scope.warning', event, event.subagent);
        if (event.type === 'verify.record') parent.emit('verify.record', event, event.subagent);
      });
      const result = await child.turn(prompt, { agent: id, signal });
      signal.throwIfAborted();
      if (result.reason !== 'done' && result.reason !== 'max-turns') throw new Error(`Subagent ${id} failed`);
      const bytes = Buffer.from(result.text);
      const truncated = bytes.length > 20_480;
      return { ok: true, output: new TextDecoder().decode(bytes.subarray(0, 20_480), { stream: truncated }), truncated };
    } finally {
      todoStore.delete(sessionId);
      bus.close();
      this.#activeTasks--;
    }
  }

  async #run(run: Run, input: string): Promise<TurnResult> {
    const { model, registry, systemPrompt, maxTurns = 40, sessionId } = run.options;
    const { signal } = run.ctx;
    if (isTirion(model)) {
      if (run.options.mode === 'plan') throw new Error('Tirion builds are disabled in plan mode');
      const permission = await authorize(run, { callId: crypto.randomUUID(), toolName: 'bash',
        arguments: { command: 'tirion --access auto' } });
      if (!permission.approved) throw new Error(permission.reason);
    }
    const tools = registry.list().map(entry => omegaTool(entry, run));
    const id = run.options.agentName ?? 'coder';
    const coder = agent({ id, name: run.options.agentName ?? 'Coder', model: model.id, tools, instructions: scrub(systemPrompt) });
    const provider = withToolCorrections(model, signal, message =>
      run.emit('error', { code: 'tool_use_failed', retryable: true, message }));
    const app = createOmega({ agents: [coder], providers: [provider], maxTurns, approveTool: req => authorize(run, req) });
    const messages = messageStream(run.emit);
    const starts = new Map<string, number>();
    for await (const item of streamRun(app, id, input, { history: this.history(), sessionId, signal })) {
      if (item.channel === 'step') this.#history = conversation(item.turn.messages);
      signal.throwIfAborted();
      if (item.channel === 'interrupt') throw item.error;
      if (item.channel === 'message') {
        messages.accept(item.event);
        signal.throwIfAborted();
      }
      if (item.channel === 'tool') presentTool(run, starts, item);
      if (item.channel === 'final') {
        const { output } = item;
        this.#history = conversation(output.messages);
        const text = textOf(output.content);
        const counts = usage(run.options, output, messages.finish(text));
        this.#totals.inputTokens += counts.inputTokens;
        this.#totals.outputTokens += counts.outputTokens;
        this.#totals.costUsd += counts.costUsd ?? 0;
        this.#contextTokens = counts.contextTokens;
        run.emit('usage', counts);
        return { reason: output.stopReason === 'turn_limit' ? 'max-turns' : 'done', text };
      }
    }
    throw new Error('Omega ended without a final answer');
  }
}

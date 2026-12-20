import type { Message } from '@future-agi/omega-core';
import { realpathSync, writeFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { addAbortSignal, type Readable } from 'node:stream';
import { text } from 'node:stream/consumers';
import { parseArgs } from 'node:util';
import type { ModelProvider } from '@future-agi/omega-core';
import { EventBus } from './agent/event-bus.ts';
import { encodeEvent, makeEvent, type AgentEvent, type EventPayload } from './agent/events.ts';
import { BUILTIN_RULES, evaluate, restrictMode } from './agent/permissions.ts';
import { listAgents } from './agent/prompt/agents.ts';
import { environmentBlock } from './agent/prompt/environment.ts';
import { discoverInstructions } from './agent/prompt/instructions.ts';
import { buildSystemPrompt } from './agent/prompt/system.ts';
import { createProvider, DEFAULT_MODEL_GUIDANCE, pickDefaultModel, resolveModel } from './agent/providers.ts';
import { AgentSession } from './agent/session.ts';
import { allTools, ToolRegistry } from './agent/tools/registry.ts';
import { loadConfig } from './config/load.ts';
import { configDir, dataDir } from './config/paths.ts';
import { diagnostic, environmentSecrets, scrub } from './ledger.ts';
import { advisoryFor, LearningStore, recordFailures } from './learning/store.ts';
import { safePath } from './safe-path.ts';
import { historyFromEvents, matchesProject, SessionStore } from './session/store.ts';

type Writer = { write(chunk: string): unknown };
type ExecIO = {
  cwd?: string; stdin?: Readable & { isTTY?: boolean }; stdout?: Writer; stderr?: Writer;
  env?: NodeJS.ProcessEnv; store?: SessionStore; model?: ModelProvider;
};

function filePath(cwd: string, file: string) {
  const path = relative(cwd, safePath(cwd, file.replaceAll('\\', '/'))).replaceAll('\\', '/');
  if (!path || /[\x00-\x1f]/.test(path)) throw new RangeError('Invalid file path');
  return path;
}

function parse(argv: string[], cwd: string) {
  const { positionals, values } = parseArgs({ args: argv, allowPositionals: true, options: {
    model: { type: 'string' }, mode: { type: 'string' }, agent: { type: 'string' },
    review: { type: 'boolean' }, 'trust-project': { type: 'boolean' }, json: { type: 'boolean' }, yes: { type: 'boolean' }, 'output-last-message': { type: 'string' },
    'max-turns': { type: 'string' }, timeout: { type: 'string' }, session: { type: 'string' },
    continue: { type: 'boolean', short: 'c' }, 'no-session': { type: 'boolean' },
    file: { type: 'string', short: 'f', multiple: true },
  } });
  if (positionals.length > 1) throw new RangeError('Expected one prompt');
  if ([values.continue, values['no-session'], values.session !== undefined].filter(Boolean).length > 1) {
    throw new RangeError('Conflicting session options');
  }
  const maxTurns = Number(values['max-turns'] ?? 40);
  if (!Number.isSafeInteger(maxTurns) || maxTurns < 1) throw new RangeError('Invalid --max-turns');
  const timeout = values.timeout === undefined ? undefined : Number(values.timeout) * 1000;
  if (timeout !== undefined && !(timeout >= 1 && timeout <= 2_147_483_647)) throw new RangeError('Invalid --timeout');
  const last = values['output-last-message'];
  const output = last === undefined ? undefined : filePath(cwd, last);
  if (output && evaluate({ tool: 'write', kind: 'edit', mode: 'auto', root: cwd, target: output }).action === 'deny') {
    throw new RangeError('Protected output path');
  }
  return { ...values, prompt: positionals[0], maxTurns, timeout, output,
    files: values.file?.map(file => filePath(cwd, file)) };
}

type Args = ReturnType<typeof parse>;

async function readPrompt(arg: string | undefined, stdin: NonNullable<ExecIO['stdin']>, signal: AbortSignal) {
  const input = stdin.isTTY ? '' : await text(addAbortSignal(signal, stdin));
  if (!arg?.trim() || arg === '-') {
    if (!input.trim()) throw new RangeError('Provide a prompt or pipe text to stdin');
    return input;
  }
  if (!input) return arg;
  let length = 3;
  for (const match of input.matchAll(/`+/g)) length = Math.max(length, match[0].length + 1);
  const fence = '`'.repeat(length);
  return `${arg}\n\n${fence}\n${input}${input.endsWith('\n') ? '' : '\n'}${fence}`;
}

async function prepare(args: Args, cwd: string, env: NodeJS.ProcessEnv, injected?: ModelProvider,
  previousModel?: string, learningStore?: LearningStore) {
  const { config, errors, trusted, ceiling } = loadConfig({ cwd, env, flags: args, trustProject: args['trust-project'] });
  const [error] = errors;
  if (error) throw new RangeError(`${error.path}: ${error.message}`);
  const agent = listAgents(config).find(item => item.id === config.defaultAgent);
  if (!agent) throw new RangeError('Expected --agent build, plan or explore');
  const modelRef = config.model ?? previousModel ?? pickDefaultModel(config, env) ?? (injected && 'scripted/test');
  if (!modelRef) throw new RangeError(DEFAULT_MODEL_GUIDANCE);
  const resolved = resolveModel(modelRef, config, env);
  const model = injected ?? createProvider(resolved, cwd);
  const { tools } = agent;
  const mode = restrictMode(agent.mode, ceiling ?? agent.mode);
  const registry = new ToolRegistry();
  for (const entry of allTools()) {
    if (tools !== 'all' && !tools.includes(entry.name)) continue;
    if (!trusted && entry.kind !== 'read') continue;
    if (mode === 'plan' && ['edit', 'execute'].includes(entry.kind)) continue;
    registry.register(entry);
  }
  const [instructions, environment] = await Promise.all([
    discoverInstructions({ cwd, config, configDir: configDir(env) }), environmentBlock({ cwd }),
  ]);
  const learningEnabled = !!learningStore && config.learning?.enabled !== false;
  const advisory = learningStore && advisoryFor(learningStore, cwd, learningEnabled, environmentSecrets(env).concat(environmentSecrets()));
  const systemPrompt = buildSystemPrompt({ agent: agent.id, mode, tools: registry.list().map(t => t.name),
    environment, instructions: instructions.text, custom: agent.description, learning: advisory });
  // Headless runs never allow a project config to exempt a protected target.
  const configRules = [...BUILTIN_RULES(mode).filter(rule => rule.action === 'deny'), ...config.permissions ?? []];
  return { agent: agent.id, learningEnabled, options: { learningEnabled, cwd, env, model, modelRef, mode, registry, systemPrompt, configRules,
    review: { enabled: args.review ?? config.review?.enabled ?? false },
    lean: config.lean, ceiling, inspectionOnly: !trusted, pricing: resolved.pricing, contextWindow: resolved.contextWindow, maxTurns: args.maxTurns,
    headless: true, interactive: !!args.yes, approve: async (request: { reason: string }) => request.reason.startsWith('config rule') ? 'deny' as const : 'allow-once' as const } };
}

function progress(stderr: Writer) {
  const calls = new Map<string, string>();
  const log = (line: string) => stderr.write(`${diagnostic(line)}\n`);
  return (event: AgentEvent) => {
    if (event.type === 'review.verdict') log(`Review (${event.verdict}): ${event.message}`);
    if (event.type === 'scope.warning') log(event.message);
    if (event.type === 'error') log(`✗ ${event.message}`);
    if (event.type === 'verify.status') log(`Verification: ${event.status}`);
    if (event.type === 'tool.call') {
      const { tool, title = tool } = event;
      const label = title.toLowerCase().startsWith(tool) ? tool + title.slice(tool.length) : `${tool} ${title}`;
      calls.set(event.callId, label);
      if (tool !== 'bash') log(`● ${label}`);
    }
    if (event.type === 'tool.result') {
      const label = calls.get(event.callId) ?? 'tool';
      calls.delete(event.callId);
      if (!event.ok) {
        const status = /denied|approval required|protected target|read-only/i.test(event.output) ? 'denied' : 'failed';
        log(`✗ ${label.split(' ')[0]} ${status}: ${event.output}`);
      } else if (label.startsWith('bash ')) log(`● ${label} (${(event.durationMs / 1000).toFixed(1)}s) ✓`);
    }
  };
}

async function resume(store: SessionStore | undefined, args: Args, cwd: string) {
  if (!store || (!args.continue && args.session === undefined)) return;
  const id = args.session ?? (await store.latest(cwd))?.id;
  if (!id) throw new RangeError('No session to continue');
  const { events, integrity, meta } = await store.load(id);
  if (!integrity.ok) throw new Error(`Invalid session chain: ${id}`);
  if (!meta || !matchesProject(meta, cwd)) throw new RangeError('Session belongs to another directory');
  return { id, history: historyFromEvents(events), model: meta.model, first: undefined };
}

async function openSession(store: SessionStore | undefined, start: EventPayload<'session.start'>) {
  const at = new Date().toISOString();
  const id = store ? (await store.create({ ...start, at })).id : crypto.randomUUID();
  return { id, history: [], first: makeEvent('session.start', { sessionId: id, turn: 0, at }, start) };
}

function recordEvents(bus: EventBus, sessionId: string, store: SessionStore | undefined, show: (event: AgentEvent) => void, secrets: string[]) {
  let pending = Promise.resolve();
  let failure: unknown;
  bus.on(raw => {
    const event: AgentEvent = secrets.length ? JSON.parse(encodeEvent(raw, secrets)) : raw;
    if (store) pending = pending.then(async () => {
      if (!failure) await store.append(sessionId, event);
    }).catch(error => { failure = error; });
    show(event);
  });
  return async () => {
    bus.close();
    await pending;
    if (store && !(await store.verify(sessionId)).ok) throw new Error('Session verification failed');
    if (failure) throw failure;
    if (bus.listenerErrors) throw new Error('Event output failed');
  };
}

function usage(session: AgentSession, start: number) {
  const { inputTokens, outputTokens, costUsd } = session.usageTotals();
  const seconds = ((performance.now() - start) / 1000).toFixed(1);
  return `tokens ${inputTokens.toLocaleString('en-US')} in · ${outputTokens.toLocaleString('en-US')} out · $${costUsd.toFixed(4)} · ${seconds}s\n`;
}

async function execute(args: Args, io: ExecIO, cwd: string, signal: AbortSignal) {
  const { stdin = process.stdin, stdout = process.stdout, stderr = process.stderr, env = process.env } = io;
  const prompt = await readPrompt(args.prompt, stdin, signal);
  const store = args['no-session'] ? undefined : io.store ?? new SessionStore(resolve(cwd, dataDir(env)), environmentSecrets(env));
  const learningStore = store && new LearningStore(store.dataDir, cwd);
  const previous = await resume(store, args, cwd);
  const { agent, options, learningEnabled } = await prepare(args, cwd, env, io.model, previous?.model, learningStore);
  const { id, history, first } = previous ?? await openSession(store, { cwd, agent, mode: options.mode, model: options.modelRef });
  const bus = new EventBus();
  const show = args.json ? (event: AgentEvent) => stdout.write(encodeEvent(event)) : progress(stderr);
  const flush = recordEvents(bus, id, store, show, io.env ? environmentSecrets(env) : []);
  const resumed = {
    turn: history.reduce((max, row) => Math.max(max, row.turn), 0),
    history: history.flatMap(({ prompt, assistantText }): Message[] => assistantText
      ? [{ role: 'user', content: prompt }, { role: 'assistant', content: assistantText }]
      : [{ role: 'user', content: prompt }]),
  };
  const session = new AgentSession({ ...options, sessionId: id, bus, evidenceDataDir: store?.dataDir,
    onMasked: () => stderr.write('Secret masked before model transmission.\n') }, resumed);
  const start = performance.now();
  let code = 1;
  try {
    if (first) show(first);
    const result = await session.turn(prompt, { signal, files: args.files });
    await flush();
    await recordFailures(learningStore, session.takeLearningFailures(), learningEnabled,
      environmentSecrets(env).concat(environmentSecrets()));
    if (!args.json) stderr.write(usage(session, start));
    if (result.reason === 'done' || result.reason === 'max-turns') {
      const text = scrub(result.text, environmentSecrets(env).concat(environmentSecrets()));
      if (args.output) writeFileSync(safePath(cwd, args.output), text);
      if (!args.json) stdout.write(text + (text.endsWith('\n') ? '' : '\n'));
      code = result.reason === 'done' ? 0 : 3;
    }
    return code;
  } finally {
    if (store && (code || signal.aborted)) stderr.write(`Session: ${id}\n`);
  }
}

export async function runExec(argv: string[], io: ExecIO = {}): Promise<number> {
  const controller = new AbortController();
  const interrupt = () => controller.abort(130);
  let timer: NodeJS.Timeout | undefined;
  process.on('SIGINT', interrupt);
  try {
    const cwd = realpathSync(io.cwd ?? process.cwd());
    const args = parse(argv, cwd);
    if (args.timeout) timer = setTimeout(() => controller.abort(124), args.timeout);
    const code = await execute(args, io, cwd, controller.signal);
    return controller.signal.reason ?? code;
  } catch (error) {
    (io.stderr ?? process.stderr).write(`${diagnostic(error)}\n`);
    return controller.signal.reason ?? (error instanceof RangeError || error instanceof TypeError ? 2 : 1);
  } finally {
    clearTimeout(timer);
    process.off('SIGINT', interrupt);
  }
}

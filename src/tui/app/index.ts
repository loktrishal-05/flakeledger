import { safeChildEnv } from '../../security/env.ts';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { Message } from '@future-agi/omega-core';
import { EventBus } from '../../agent/event-bus.ts';
import { makeEvent, type AgentEvent } from '../../agent/events.ts';
import { McpManager } from '../../agent/mcp.ts';
import { discoverInstructions } from '../../agent/prompt/instructions.ts';
import { environmentBlock } from '../../agent/prompt/environment.ts';
import { buildSystemPrompt } from '../../agent/prompt/system.ts';
import type { Mode } from '../../agent/permissions.ts';
import { createProvider, DEFAULT_MODEL_GUIDANCE, pickDefaultModel, resolveModel } from '../../agent/providers.ts';
import { AgentSession, type ApprovalRequest } from '../../agent/session.ts';
import { allTools, ToolRegistry } from '../../agent/tools/registry.ts';
import { restrictMode } from '../../agent/permissions.ts';
import type { ConfigFlags } from '../../config/load.ts';
import { loadCommands } from '../../agent/commands.ts';
import { loadAgents } from '../../ext/agents.ts';
import { configDir, dataDir } from '../../config/paths.ts';
import type { FlakeConfig } from '../../config/schema.ts';
import { resolveExecutable } from '../../exec-path.ts';
import { safePath } from '../../safe-path.ts';
import { environmentSecrets } from '../../ledger.ts';
import { advisoryFor, LearningStore, recordFailures } from '../../learning/store.ts';
import { matchesProject, SessionStore } from '../../session/store.ts';
import { detectCapabilities } from '../term/caps.ts';
import { TuiApp } from './app.ts';
import { sessionUndo } from './undo.ts';
import { SelectDialog } from './dialogs/select.ts';
import { SessionView, type SessionOptions } from './session-view.ts';
import { PlainView, type PlainStreams } from '../plain.ts';

export type TuiFlags = ConfigFlags & { continue?: boolean; session?: string; plain?: boolean };
type Options = {
  cwd: string; config: FlakeConfig; flags: TuiFlags; trusted?: boolean; ceiling?: Mode; store?: SessionStore;
  createApp?(view: SessionView): TuiApp;
  streams?: PlainStreams;
  compact?(session: AgentSession): unknown;
  provider?: typeof createProvider;
};

function branch(cwd: string) {
  try {
    return execFileSync(resolveExecutable('git'), ['branch', '--show-current'], {
      cwd, env: safeChildEnv(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 2000,
    }).trim();
  } catch { return ''; }
}

function resumeFrom(events: AgentEvent[]) {
  let turn = 0;
  const history: Message[] = [];
  for (const e of events) {
    turn = Math.max(turn, e.turn);
    if (e.type === 'turn.start') history.push({ role: 'user', content: e.prompt });
    if (e.type === 'message.end') history.push({ role: 'assistant', content: e.text });
  }
  return { turn, history };
}

// Scope durable decisions to this project, but keep them outside the writable checkout.
// Hash exact targets so commands are neither stored in plaintext nor interpreted as globs.
export async function projectApproval(root: string, cwd: string, view: SessionView, req: ApprovalRequest) {
  const digest = createHash('sha256').update(JSON.stringify([cwd, req.tool, req.target])).digest('hex');
  const path = safePath(root, `project-grants/${digest}`);
  if (existsSync(path)) return 'allow-once';
  const decision = await view.approve(req);
  if (decision === 'allow-always') {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, '', { flag: 'wx', mode: 0o600 });
  }
  return decision;
}

function terminal(root: SessionView, config: FlakeConfig) {
  const { stdin, stdout, env, platform } = process;
  const { isTTY, columns, rows } = stdout;
  const caps = detectCapabilities({ env, isTTY, platform, columns, rows });
  return new TuiApp({ root, config, caps, stdin, stdout, env });
}

export async function startTui(options: Options) {
  const { flags, store = new SessionStore(dataDir()), provider = createProvider } = options;
  const config = { ...options.config };
  if (options.ceiling) config.mode = restrictMode(config.mode ?? 'build', options.ceiling);
  if (flags.theme) config.theme = flags.theme;
  const motion = flags.motion;
  if (motion === 'off' || motion === 'auto' || motion === 'full' || motion === 'reduced') config.motion = motion;
  // The store records resolve(cwd); compare against the same form (forward slashes, trailing separators).
  const cwd = resolve(options.cwd);
  const extensions = { cwd, configDir: configDir(), config, trusted: options.trusted };
  const agents = await loadAgents(extensions);
  const primary = agents.filter(entry => entry.scope !== 'subagent');
  const selected = primary.find(entry => entry.id === (flags.agent ?? config.defaultAgent ?? 'build'));
  if (!selected) throw new RangeError('Unknown primary agent');
  const latest = flags.continue ? await store.latest(cwd) : undefined;
  if (flags.continue && !latest) throw new Error('No session for this project');
  const registry = new ToolRegistry();
  for (const entry of allTools()) if (options.trusted !== false || entry.kind === 'read') registry.register(entry);
  const mcp = new McpManager({ config: config.mcp, cwd, env: process.env, reserved: registry.list().map(t => t.name) });
  const startup = new AbortController();
  const [instructions, environment] = await Promise.all([
    discoverInstructions(extensions), environmentBlock({ cwd }),
  ]);
  const learningEnabled = config.learning?.enabled !== false;
  const learningStore = new LearningStore(store.dataDir, cwd);
  function systemPrompt(mode: Mode, agent: string) {
    const learning = advisoryFor(learningStore, cwd, learningEnabled, environmentSecrets());
    return buildSystemPrompt({ mode, agent, instructions: instructions.text, environment,
      tools: registry.list().map(tool => tool.name), learning });
  }
  async function flushLearning(current: AgentSession | undefined) {
    if (!current || !learningEnabled || !id || failure) return;
    const failures = current.takeLearningFailures();
    if (!failures.length) return;
    try {
      if ((await store.verify(id)).ok) await recordFailures(learningStore, failures, true, environmentSecrets());
    } catch {
      // Unverifiable sessions provide no advice.
    }
  }
  let undo: ReturnType<typeof sessionUndo>;
  let turnNumber: number;
  let reviewEnabled = config.review?.enabled ?? false;
  let agent: AgentSession | undefined;
  let baseModel: ReturnType<typeof modelOptions> | undefined;
  let controller: AbortController | undefined;
  let writing = Promise.resolve();
  let failure: unknown;
  let active: Promise<void> | undefined;
  let id = flags.session ?? latest?.id;
  const bus = new EventBus();
  const caps = detectCapabilities({ env: process.env, platform: process.platform, isTTY: process.stdout.isTTY });
  const plain = !options.createApp && (options.streams || flags.plain || config.tui?.plain ||
    process.env.FLAKELEDGER_PLAIN === '1' || !caps.tty || !caps.unicode || !process.stdin.isTTY);
  const hooks: SessionOptions = {
    mode: config.mode, ceiling: options.ceiling, agent: selected.id, agents, modelPinned: !!flags.model,
    model: pickDefaultModel(config, process.env) ?? '', branch: branch(cwd),
    config, dataDir: store.dataDir,
    hidden: config.tui?.sidebar === 'hide', scrollSpeed: config.tui?.scrollSpeed,
    cwd, commands: (await loadCommands(extensions)).filter(command =>
      (options.trusted !== false && options.ceiling !== 'plan') || !command.needsShell.length),
    getMcpStatus: () => Object.keys(config.mcp ?? {}).length ? mcp.status() : undefined,
    runTurn(prompt, files, turn) { active = run(prompt, files, turn); return active; },
    interrupt: () => controller?.abort(),
    onMode: (mode, name) => agent?.setMode(mode, systemPrompt(mode, name)),
    onRestore: direction => options.trusted === false ? undefined : undo.restore(direction),
    onModel(ref) {
      baseModel = modelOptions(ref);
      agent?.setModel(baseModel.model, ref, baseModel);
    },
    onNew: () => open(),
    async onSessions() {
      const sessions = await store.list({ cwd });
      if (view instanceof PlainView) {
        view.print(sessions.map(s => s.id + '  ' + s.title).join('\n') + '\n');
        return;
      }
      app!.ctx.requestRender();
      const selected = await app!.ctx.dialogs.push(new SelectDialog({ title: 'Sessions', placeholder: 'Filter sessions',
        current: id, unicode: app!.ctx.caps.unicode,
        items: sessions.map(s => ({ label: s.title, detail: s.id, value: s.id })) }));
      if (selected && selected !== id) await open(selected);
    },
    async onVerify() {
      const { ok, events } = await verify();
      const text = `${events} events · chain ${ok ? 'verified' : 'invalid'}`;
      if (view instanceof PlainView) view.print(text.replace('·', '-') + '\n');
      else app!.ctx.toasts.push({ kind: ok ? 'success' : 'error', text }, app!.ctx.now());
    },
    onReview() {
      reviewEnabled = !reviewEnabled;
      agent?.setReview(reviewEnabled);
      const text = `End-of-turn review ${reviewEnabled ? 'enabled' : 'disabled'}`;
      if (view instanceof PlainView) view.print(text + '\n');
      else app!.ctx.toasts.push({ kind: 'success', text }, app!.ctx.now());
    },
    onCompact() {
      if (!agent) throw new Error('Compaction unavailable');
      return options.compact ? options.compact(agent) : agent.compact();
    },
  };
  const view = plain ? new PlainView(hooks, options.streams ?? { input: process.stdin, output: process.stdout }) : new SessionView(hooks);
  const app = view instanceof PlainView ? undefined : options.createApp?.(view) ?? terminal(view, config);
  let resume = resumeFrom([]);

  async function open(existing?: string) {
    await writing;
    if (failure) throw failure;
    await flushLearning(agent);
    const selected = existing ?? (await store.create({ cwd, model: view.modelFor(), mode: view.mode, agent: view.agent })).id;
    const { events, integrity, meta } = await store.load(selected);
    if (!integrity.ok || !meta || !matchesProject(meta, cwd)) throw new Error('Invalid session chain or project mismatch');
    id = selected;
    agent = undefined;
    baseModel = undefined;
    if (existing && !flags.model && meta.model) view.model = meta.model;
    const start = events.find(e => e.type === 'session.start');
    if (existing && start && !flags.mode && !flags.agent) view.restoreAgent(start.agent, start.mode);
    resume = resumeFrom(events);
    turnNumber = resume.turn;
    undo = sessionUndo(app?.ctx, cwd, store.dataDir, selected, view instanceof PlainView ? text => view.print(text + '\n') : undefined);
    view.reset(events);
    if (meta.title && meta.title !== 'Untitled session') view.transcript.title = meta.title;
    view.setChain({ ok: integrity.ok, events: events.length });
  }

  async function verify() {
    const sessionId = id!;
    const pending = writing;
    await pending;
    if (failure) throw failure;
    const chain = await store.verify(sessionId);
    if (sessionId === id && pending === writing && !controller) view.setChain(chain);
    return chain;
  }

  function modelOptions(ref: string) {
    const info = resolveModel(ref, config, process.env);
    return { model: provider(info, cwd), modelRef: ref, pricing: info.pricing, contextWindow: info.contextWindow };
  }

  function makeAgent(ref: string) {
    const sessionId = id!;
    baseModel ??= modelOptions(ref);
    return new AgentSession({
      agents, resolveModel: modelOptions,
      review: { enabled: reviewEnabled }, compaction: config.compaction, lean: config.lean,
      onMasked() {
        const text = 'Secret masked before model transmission.';
        if (view instanceof PlainView) view.print(text + '\n');
        else app!.ctx.toasts.push({ kind: 'error', text }, app!.ctx.now());
      },
      onTitle(title) {
        bus.emit(makeEvent('session.title', { sessionId, turn: 1, at: new Date().toISOString() }, { title }));
        // A title arriving during snapshot capture is covered by the turn's final verify.
        if (sessionId === id && !controller) void verify().catch(() => undefined);
      },
      sessionId: id!, learningEnabled, cwd, bus, registry, interactive: true, mode: restrictMode(view.mode, options.ceiling ?? view.mode), ceiling: options.ceiling, inspectionOnly: options.trusted === false, configRules: config.permissions ?? [],
      ...baseModel,
      ask: q => view.ask(q), webfetch: config.webfetch,
      systemPrompt: systemPrompt(view.mode, view.agent), store,
      approve: req => req.reason.startsWith('config rule') ? view.approve(req) : projectApproval(store.dataDir, cwd, view, req),
    }, resume);
  }

  async function run(prompt: string, files: string[], turn?: { agent?: string; model?: string }) {
    if (failure) throw failure;
    const name = turn?.agent ?? view.agent;
    const definition = primary.find(entry => entry.id === name);
    if (!definition) throw new RangeError('Unknown primary agent');
    const ref = turn?.model ?? view.modelFor(name);
    if (!ref) throw new Error(DEFAULT_MODEL_GUIDANCE);
    // Find out before calling a model. The store still rejects a turn started in the same instant.
    const { events } = await store.load(id!);
    if (events.some(event => event.type === 'turn.start' && !event.subagent && event.turn > turnNumber)) {
      throw new Error('Another console continued this session. Reopen it to load the new turns.');
    }
    agent ??= makeAgent(ref);
    const override = ref === baseModel?.modelRef ? baseModel : modelOptions(ref);
    controller = new AbortController();
    const number = ++turnNumber;
    const before = undo.capture('beforeTurn', number);
    // Delegated tools are a subset of the parent's registry. Only explicitly
    // read-only agents can start while Git initializes the first snapshot.
    const readOnly = definition.tools !== 'all' && definition.tools.every(tool =>
      tool === 'task' || registry.get(tool)?.kind === 'read');
    try {
      if (!readOnly) await before;
      agent.setMode(restrictMode(view.mode, options.ceiling ?? view.mode), systemPrompt(view.mode, name));
      await agent.turn(prompt, { agent: name, override, files, signal: controller.signal });
    } finally {
      await before;
      await undo.capture('afterTurn', number);
      controller = undefined;
      await verify();
    }
  }

  bus.on(event => {
    writing = writing.then(async () => {
      if (!failure) await store.append(event.sessionId, event);
    }).catch(error => {
      failure = error;
      controller?.abort();
      if (view instanceof PlainView) view.stop(1);
      else app!.ctx.exit(1);
    });
    if (event.sessionId === id) view.apply(event);
  });
  await open(id);
  try {
    void mcp.connectAll(startup.signal, tools => {
      for (const entry of tools) registry.register(entry);
      app?.ctx.requestRender();
    });
    return await (view instanceof PlainView ? view.start() : app!.start());
  } finally {
    controller?.abort();
    startup.abort();
    await mcp.closeAll();
    await active?.catch(() => undefined);
    await writing;
    await flushLearning(agent);
    if (failure) throw failure;
  }
}

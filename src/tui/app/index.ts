import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { Message } from '@future-agi/omega-core';
import { EventBus } from '../../agent/event-bus.ts';
import { makeEvent, type AgentEvent } from '../../agent/events.ts';
import { McpManager } from '../../agent/mcp.ts';
import { createProvider, DEFAULT_MODEL_GUIDANCE, pickDefaultModel, resolveModel } from '../../agent/providers.ts';
import { AgentSession, type ApprovalRequest } from '../../agent/session.ts';
import { allTools, ToolRegistry } from '../../agent/tools/registry.ts';
import type { ConfigFlags } from '../../config/load.ts';
import { loadCommands } from '../../agent/commands.ts';
import { configDir, dataDir } from '../../config/paths.ts';
import type { FlakeConfig } from '../../config/schema.ts';
import { resolveExecutable } from '../../exec-path.ts';
import { scrub } from '../../ledger.ts';
import { safePath } from '../../safe-path.ts';
import { SessionStore } from '../../session/store.ts';
import { detectCapabilities } from '../term/caps.ts';
import { TuiApp } from './app.ts';
import { SessionView, showDialog } from './session-view.ts';

export type TuiFlags = ConfigFlags & { continue?: boolean; session?: string };
type Options = {
  cwd: string; config: FlakeConfig; flags: TuiFlags; store?: SessionStore;
  createApp?(view: SessionView): TuiApp;
  compact?(session: AgentSession): unknown;
};

function branch(cwd: string) {
  try {
    return execFileSync(resolveExecutable('git'), ['branch', '--show-current'], {
      cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 2000,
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
  const { config, flags, store = new SessionStore(dataDir()) } = options;
  // The store records resolve(cwd); compare against the same form (forward slashes, trailing separators).
  const cwd = resolve(options.cwd);
  const latest = flags.continue ? await store.latest(cwd) : undefined;
  if (flags.continue && !latest) throw new Error('No session for this project');
  const registry = new ToolRegistry();
  for (const entry of allTools()) registry.register(entry);
  const mcp = new McpManager({ config: config.mcp, cwd, env: process.env, reserved: registry.list().map(t => t.name) });
  const startup = new AbortController();
  let agent: AgentSession | undefined;
  let controller: AbortController | undefined;
  let writing = Promise.resolve();
  let failure: unknown;
  let active: Promise<void> | undefined;
  let id = flags.session ?? latest?.id;
  const bus = new EventBus();
  const view = new SessionView({
    mode: config.defaultAgent === 'plan' && !flags.mode ? 'plan' : config.mode,
    agent: config.defaultAgent, model: pickDefaultModel(config, process.env) ?? '', branch: branch(cwd),
    hidden: config.tui?.sidebar === 'hide', scrollSpeed: config.tui?.scrollSpeed,
    cwd, commands: await loadCommands({ cwd, configDir: configDir(), config }),
    getMcpStatus: () => Object.keys(config.mcp ?? {}).length ? mcp.status() : undefined,
    runTurn(prompt, files, turn) { active = run(prompt, files, turn); return active; },
    interrupt: () => controller?.abort(),
    onMode: mode => agent?.setMode(mode),
    onModel(ref) {
      const info = resolveModel(ref, config, process.env);
      agent?.setModel(createProvider(info), ref, info);
    },
    onNew: () => open(),
    async onSessions() {
      const sessions = await store.list({ cwd });
      showDialog(app.ctx, 'Sessions', sessions.map(s => `${s.id}  ${s.title}`).join('\n'));
    },
    async onVerify() {
      const { ok, events } = await verify();
      const text = `${events} events · chain ${ok ? 'verified' : 'invalid'}`;
      app.ctx.toasts.push({ kind: ok ? 'success' : 'error', text }, app.ctx.now());
    },
    onCompact() {
      if (!agent || !options.compact) throw new Error('Compaction unavailable');
      return options.compact(agent);
    },
  });
  const app = options.createApp?.(view) ?? terminal(view, config);
  let resume = resumeFrom([]);

  async function open(existing?: string) {
    await writing;
    if (failure) throw failure;
    const selected = existing ?? (await store.create({ cwd, model: view.model, mode: view.mode, agent: view.agent })).id;
    const { events, integrity, meta } = await store.load(selected);
    if (!integrity.ok || !meta || meta.cwd !== scrub(cwd)) throw new Error('Invalid session chain or project mismatch');
    id = selected;
    agent = undefined;
    if (!flags.model && meta.model) view.model = meta.model;
    resume = resumeFrom(events);
    view.reset(events);
    view.setChain({ ok: integrity.ok, events: events.length });
  }

  async function verify() {
    await writing;
    if (failure) throw failure;
    const chain = await store.verify(id!);
    view.setChain(chain);
    return chain;
  }

  function makeAgent(ref: string) {
    const info = resolveModel(ref, config, process.env);
    const sessionId = id!;
    return new AgentSession({
      compaction: config.compaction,
      onTitle(title) {
        bus.emit(makeEvent('session.title', { sessionId, turn: 1, at: new Date().toISOString() }, { title }));
        // The title lands after the post-turn verify, so verify again to keep the chain badge truthful.
        void verify().catch(() => undefined);
      },
      sessionId: id!, cwd, bus, registry, interactive: true, mode: view.mode, configRules: config.permissions ?? [],
      model: createProvider(info), modelRef: ref, pricing: info.pricing, contextWindow: info.contextWindow,
      systemPrompt: 'Help with code in the current project. Follow project instructions and respect the selected permissions.',
      ask: q => view.ask(q), webfetch: config.webfetch,
      approve: req => projectApproval(dataDir(), cwd, view, req),
    }, resume);
  }

  async function run(prompt: string, files: string[], turn?: { agent?: string; model?: string }) {
    if (failure) throw failure;
    const initial = view.model || turn?.model;
    if (!initial) throw new Error(DEFAULT_MODEL_GUIDANCE);
    agent ??= makeAgent(initial);
    const ref = turn?.model;
    const info = ref ? resolveModel(ref, config, process.env) : undefined;
    const override = {
      ...(info && { model: createProvider(info), modelRef: ref, pricing: info.pricing, contextWindow: info.contextWindow }),
      ...(turn?.agent === 'plan' && { mode: 'plan' as const }),
    };
    controller = new AbortController();
    await agent.turn(prompt, { agent: turn?.agent, override, files, signal: controller.signal });
    controller = undefined;
    await verify();
  }

  bus.on(event => {
    writing = writing.then(async () => {
      if (!failure) await store.append(event.sessionId, event);
    }).catch(error => {
      failure = error;
      controller?.abort();
      app.ctx.exit(1);
    });
    view.apply(event);
  });
  await open(id);
  try {
    void mcp.connectAll(startup.signal, tools => {
      for (const entry of tools) registry.register(entry);
      app.ctx.requestRender();
    });
    return await app.start();
  } finally {
    controller?.abort();
    startup.abort();
    await mcp.closeAll();
    await active?.catch(() => undefined);
    await writing;
    if (failure) throw failure;
  }
}

import { expandCommand, type Command } from '../../agent/commands.ts';
import { commandOutput } from '../../agent/tools/bash.ts';
import { Deferred } from './dialogs/dialog.ts';
import { detectTrigger, slashCompleter } from './editor/complete.ts';
import type { AgentEvent } from '../../agent/events.ts';
import type { McpStatus } from '../../agent/mcp.ts';
import { restrictMode, type Mode } from '../../agent/permissions.ts';
import type { AgentDefinition } from '../../agent/prompt/agents.ts';
import type { ApprovalRequest } from '../../agent/session.ts';
import { isRecord } from '../../config/schema.ts';
import { diagnostic } from '../../ledger.ts';
import type { Rect, ScreenBuffer } from '../term/buffer.ts';
import type { InputEvent } from '../term/keys.ts';
import pkg from '../../../package.json' with { type: 'json' };
import { homeLabel } from '../../agent/prompt/environment.ts';
import { listModels } from '../../agent/providers.ts';
import type { FlakeConfig } from '../../config/schema.ts';
import { agents, attachments, bindings, createEditor, openPalette } from './commands.ts';
import { helpDialog } from './dialogs/help.ts';
import { modelDialog } from './dialogs/models.ts';
import { SelectDialog } from './dialogs/select.ts';
import { themeDialog } from './dialogs/themes.ts';
import { HomeScene } from './home/home.ts';
import { resolveTheme } from '../theme/load.ts';
import { Palette } from '../theme/palette.ts';
import { spinnerFrame } from '../ui/spinner.ts';
import { drawText, wrap } from '../ui/text.ts';
import type { Question } from '../../agent/tools/types.ts';
import { Approvals } from './approval.ts';
import { drawSidebar, type Chain } from './sidebar.ts';
import { drawStatus } from './status.ts';
import { Transcript } from './transcript.ts';
import { TranscriptView } from './transcript-view.ts';
import type { AppContext, View } from './view.ts';

export type SessionOptions = {
  mode?: Mode; ceiling?: Mode; agent?: string; model?: string; branch?: string; hidden?: boolean; scrollSpeed?: number;
  cwd?: string;
  modelPinned?: boolean;
  runShell?: typeof commandOutput;
  commands?: Command[];
  agents?: AgentDefinition[];
  runTurn(prompt: string, files: string[], turn?: { agent?: string; model?: string }): unknown;
  interrupt?(): void;
  onCommand?(name: string, args: string): unknown;
  dataDir?: string; config?: FlakeConfig;
  onMode?(mode: Mode, agent: string): void;
  onRestore?(direction: 'undo' | 'redo'): unknown;
  onModel?(ref: string): void;
  onHelp?(ctx: AppContext): void;
  onPalette?(ctx: AppContext): void;
  onNew?(): unknown;
  onSessions?(): unknown;
  onCompact?(): unknown;
  onReview?(): unknown;
  onVerify?(): unknown;
  getMcpStatus?(): McpStatus[] | undefined;
};

function confirmShell(ctx: AppContext, commands: string[]) {
  const done = new Deferred<boolean>();
  let visible = false;
  const dialog = {
    result: done.promise,
    get closed() { return done.closed; },
    draw(buf: ScreenBuffer, r: Rect) {
      buf.fill(r, ' ', ctx.palette.style('surface'));
      const lines = wrap(JSON.stringify(commands), r.width, { hard: true });
      visible = r.width >= 25 && lines.length < r.height;
      const question = visible ? 'Run shell commands? [y/n]' : 'Resize to review or press n';
      drawText(buf, r, [question, ...lines].map(text => [{ text, style: ctx.palette.style('textPrimary') }]));
    },
    handle(event: InputEvent) {
      if (event.type !== 'key') return false;
      const yes = visible && event.text === 'y';
      if (yes || event.text === 'n' || event.name === 'escape') done.resolve(yes);
      return true;
    },
  };
  if (ctx.dialogs) return ctx.dialogs.push(dialog);
  // Standalone command hosts can still provide the View-based dialog interface.
  const host = ctx as AppContext & { openDialog(view: View): void; closeDialog(): void };
  host.openDialog(dialog);
  return done.promise.finally(() => host.closeDialog());
}

export class SessionView implements View {
  transcript = new Transcript();
  #messages = new TranscriptView(this.transcript);
  readonly #options: SessionOptions;
  readonly #approvals = new Approvals();
  readonly editor;
  readonly #cwdLabel: string;
  #home?: HomeScene;
  #dialogLabel = '';
  #extensions?: ReturnType<SessionView['suggestions']>;
  #homePalette?: Palette;
  #homeModel?: string;
  #cursor: { x: number; y: number } | null = null;
  #ctx?: AppContext;
  #start?: number;
  #tick = 0;
  #hidden: boolean;
  #busy = false;
  #chain?: Chain;
  #requestedMode: Mode;
  #modelPinned: boolean;
  mode: Mode;
  agent: string;
  model: string;

  constructor(options: SessionOptions) {
    this.#options = { ...options, agents: options.agents?.filter(agent => agent.scope !== 'subagent') };
    const cwd = options.cwd ?? process.cwd();
    this.#cwdLabel = homeLabel(cwd);
    const editor = createEditor(cwd, options.dataDir, text => void this.#submit(text, this.#ctx!));
    this.editor = Object.defineProperty(editor, 'text', {
      get: () => editor.buffer.text(), set: (text: string) => editor.buffer.setText(text),
    }) as typeof editor & { text: string };
    this.#hidden = !!options.hidden;
    this.mode = options.mode ?? 'build';
    this.#requestedMode = this.mode;
    this.agent = options.agent ?? 'build';
    this.#selectAgent(this.agent);
    this.model = options.model ?? '';
    this.#modelPinned = !!options.modelPinned;
  }

  modelFor(id = this.agent) {
    const selected = this.#options.agents?.find(agent => agent.id === id);
    return this.#modelPinned ? this.model : selected?.model ?? this.model;
  }

  get preferences() { return { cwd: this.#options.cwd, config: this.#options.config }; }
  get approving() { return this.#approvals.pending; }

  reset(events: readonly AgentEvent[] = []) {
    this.transcript = new Transcript();
    for (const event of events) this.transcript.apply(event);
    this.transcript.finish();
    this.#messages = new TranscriptView(this.transcript);
    this.#chain = undefined;
    this.#ctx?.requestRender();
  }

  #help(ctx: AppContext, palette = false) {
    const hook = palette ? this.#options.onPalette : this.#options.onHelp;
    if (hook) return hook(ctx);
    if (palette) openPalette(ctx, prompt => void this.#submit(prompt, ctx));
    else void ctx.dialogs.push(helpDialog(ctx.keymap, ctx.caps.unicode));
    const dialog = ctx.dialogs.top!;
    const handle = dialog.handle.bind(dialog);
    this.#dialogLabel = palette ? 'Commands' : 'Help';
    dialog.handle = event => {
      if (event.type === 'key') {
        if (palette && event.name === 'f1') {
          handle({ ...event, name: 'escape' });
          this.#help(ctx);
          return true;
        }
        if (!palette && event.text === 'x') return handle({ ...event, name: 'escape' });
        if (palette && event.text) this.#dialogLabel = 'Filter';
      }
      return handle(event);
    };
    void dialog.result.then(() => { if (!ctx.dialogs.isOpen) this.#dialogLabel = ''; });
  }

  restoreAgent(id: string, mode: Mode) {
    this.#requestedMode = mode;
    this.#selectAgent(id);
  }

  #selectAgent(id: string) {
    const agent = this.#options.agents?.find(entry => entry.id === id);
    const requested = restrictMode(this.#requestedMode, this.#options.ceiling ?? this.#requestedMode);
    this.mode = id === 'build' ? requested : restrictMode(requested, agent?.mode ?? 'plan');
    this.agent = id;
    this.#options.onMode?.(this.mode, id);
  }

  private suggestions() {
    const { buffer } = this.editor;
    const trigger = detectTrigger(buffer);
    if (!trigger || trigger.kind === 'file') return;
    const { commands = [], agents } = this.#options;
    if (trigger.kind === 'agent' ? !agents : !commands.length) return;
    const completer = slashCompleter(commands, agents);
    const rows = completer.suggest(buffer);
    if (trigger.kind === 'command' && !rows.some(row => commands.some(cmd => !cmd.warning && cmd.name === row.label))) return;
    return { buffer, trigger, completer, rows, selected: 0 };
  }

  async #custom(cmd: Command, args: string, ctx: AppContext) {
    if (cmd.needsShell.length && !await confirmShell(ctx, cmd.needsShell)) return;
    this.#begin();
    try {
      const { prompt, agent, model } = await expandCommand(cmd, args, {
        runShell: command => (this.#options.runShell ?? commandOutput)(command, this.#options.cwd ?? process.cwd()),
      });
      this.#messages.scroll.scrollToBottom();
      await this.#options.runTurn(prompt, [], { agent, model });
    } finally {
      this.#finish();
    }

  }

  async #chooseAgent(ctx: AppContext) {
    const choice = await ctx.dialogs.push(new SelectDialog({ title: 'Agent', placeholder: 'Filter agents',
      current: this.agent, unicode: ctx.caps.unicode,
      items: (this.#options.agents ?? agents).map(({ id, label, description }) => ({ value: id, label, detail: description })) }));
    if (choice) this.#selectAgent(choice);
  }

  async #chooseModel(ctx: AppContext) {
    const rows = await listModels(this.#options.config ?? {}, process.env);
    const dialog = modelDialog(rows.map(row => ({ ...row, current: row.ref === this.modelFor(),
      keyStatus: row.needsKey ? (row.hasKey ? 'set' : 'missing') : 'not-needed' })), ctx.caps.unicode);
    ctx.requestRender();
    const ref = await ctx.dialogs.push(dialog);
    if (ref) this.command('/model ' + ref, ctx);
  }

  #chooseTheme(ctx: AppContext) {
    return ctx.dialogs.push(themeDialog(ctx.themes, ctx.theme.id, theme => {
      ctx.theme = theme;
      ctx.palette = new Palette(theme, ctx.caps);
    }, ctx.caps.unicode));
  }

  command(prompt: string, ctx?: AppContext) {
    const [name = '', ...words] = prompt.slice(1).split(/\s+/);
    const args = words.join(' ');
    const hooks = this.#options;
    switch (name) {
      case 'help': if (ctx) return this.#help(ctx); break;
      case 'exit': return ctx?.exit();
      case 'clear':
        this.transcript.clearMessages();
        this.#messages = new TranscriptView(this.transcript);
        return;
      case 'mode':
        if (args !== 'plan' && args !== 'build' && args !== 'auto') throw new Error('Use /mode plan|build|auto');
        this.#requestedMode = args;
        return this.#selectAgent(this.agent);
      case 'sidebar': this.#hidden = !this.#hidden; return;
      case 'undo': case 'redo': if (hooks.onRestore) return hooks.onRestore(name); break;
      case 'agent': if (ctx) return this.#chooseAgent(ctx); break;
      case 'model':
        if (!args) {
          if (ctx) return this.#chooseModel(ctx);
          break;
        }
        hooks.onModel?.(args);
        this.model = args;
        this.#modelPinned = true;
        return;
      case 'theme': {
        if (!ctx) break;
        if (!args) return this.#chooseTheme(ctx);
        const { theme, warning } = resolveTheme(args, ctx.themes);
        if (warning) throw new Error(warning);
        ctx.theme = theme;
        ctx.palette = new Palette(theme, ctx.caps);
        return;
      }
      case 'new': return hooks.onNew ? hooks.onNew() : this.reset();
      case 'sessions': if (hooks.onSessions) return hooks.onSessions(); break;
      case 'review-turn': if (hooks.onReview) return hooks.onReview(); break;
      case 'compact': if (hooks.onCompact) return hooks.onCompact(); break;
      case 'verify': if (hooks.onVerify) return hooks.onVerify(); break;
      case 'mcp': {
        if (!ctx) break;
        const servers = hooks.getMcpStatus?.();
        const lines = servers?.map(s => `${s.name}  ${s.error ?? s.status}  ${s.tools} tools`);
        const labels = lines?.length ? lines : [servers ? 'Connecting…' : 'none configured'];
        return ctx.dialogs.push(new SelectDialog({ title: 'MCP servers', placeholder: 'Filter servers',
          items: labels.map(label => ({ value: label, label })), unicode: ctx.caps.unicode }));
      }
    }
    const custom = hooks.commands?.find(cmd => cmd.name === name && !cmd.warning);
    if (custom && ctx) return this.#custom(custom, prompt.slice(name.length + 1).trimStart(), ctx);
    if (hooks.onCommand) return hooks.onCommand(name, args);
    throw new Error(`Unavailable command: /${name}`);
  }

  async #submit(prompt: string, ctx: AppContext) {
    if (this.#busy || this.running) return;
    this.#busy = true;
    const command = prompt.startsWith('/');
    try {
      if (command) {
        const result = this.command(prompt.trim(), ctx);
        if (result) await result;
      } else {
        this.#begin();
        this.#messages.scroll.scrollToBottom();
        const mention = prompt.startsWith('@@') ? prompt.indexOf(' ') : -1;
        const id = mention > 2 ? prompt.slice(2, mention) : undefined;
        const selected = this.#options.agents?.some(agent => agent.id === id);
        const text = selected ? prompt.slice(mention + 1).trimStart() : prompt;
        const result = this.#options.runTurn(text, attachments(text), selected ? { agent: id } : undefined);
        if (result) await result;
      }
    } catch (error) {
      ctx.toasts.push({ text: diagnostic(error), kind: 'error' }, ctx.now());
    } finally {
      this.#busy = false;
      if (!command) this.#finish();
      ctx.requestRender();
    }
  }

  action(name: string, ctx: AppContext) {
    if (this.#approvals.questioning) return false;
    if (name === 'session.interrupt') return this.interrupt();
    if (this.#approvals.pending) return false;
    if (name === 'app.palette') this.#help(ctx, true);
    else if (name === 'app.help') this.#help(ctx);
    else if (name === 'sidebar.toggle') this.#hidden = !this.#hidden;
    else if (name === 'input.submit') {
      if (this.editor.text.trim() === '/exit') {
        ctx.exit();
        return true;
      }
      if (this.#busy || this.running) return true;
      if (this.#ctx) return false;
      const prompt = this.editor.text;
      this.editor.text = '';
      if (prompt.trim()) void this.#submit(prompt, ctx);
    } else if (name === 'agent.cycle') {
      const suggestions = this.#ctx ? this.#extensions : this.suggestions();
      const choice = suggestions?.rows[suggestions.selected];
      if (choice && suggestions) {
        suggestions.completer.accept(suggestions.buffer, choice);
        this.#extensions = undefined;
        return true;
      }
      if (this.editor.menu) return false;
      if (this.running || this.#busy) return true;
      const ids = this.#options.agents?.map(agent => agent.id) ?? ['build', 'plan'];
      if (ids.length) this.#selectAgent(ids[(ids.indexOf(this.agent) + 1) % ids.length]!);
    } else {
      const command = bindings.get(name);
      if (!command) return this.#messages.action(name);
      void this.#submit('/' + command, ctx);
    }
    return true;
  }

  handle(event: InputEvent, ctx: AppContext, action?: string) {
    if (this.#approvals.pending) this.#approvals.handle(event);
    else if (event.type === 'mouse') return this.#messages.handle(event, this.#options.scrollSpeed);
    else if (event.type === 'key' && event.text === '?' && this.promptEmpty()) this.#help(ctx);
    else {
      try { return this.#edit(event, action); }
      catch (error) { ctx.toasts.push({ text: diagnostic(error), kind: 'error' }, ctx.now()); }
    }
    return true;
  }

  #edit(event: InputEvent, action?: string) {
    const menu = this.#extensions;
    if (menu?.rows.length && event.type === 'key') {
      if (event.name === 'escape') {
        this.#extensions = undefined;
        return true;
      }
      if (event.name === 'up' || event.name === 'down') {
        const count = menu.rows.length;
        menu.selected = (menu.selected + count + (event.name === 'up' ? -1 : 1)) % count;
        return true;
      }
    }
    const handled = this.editor.handle(event, { action, pending: false });
    if (!handled) return false;
    this.#extensions = this.suggestions();
    if (this.#extensions && this.editor.menu && event.type === 'key') {
      // A project agent or command menu supersedes the built-in suggestions.
      this.editor.handle({ ...event, name: 'escape' });
    }
    return true;
  }

  setChain(chain: Chain) { this.#chain = chain; this.#ctx?.requestRender(); }
  cursor() { return this.#cursor; }
  promptEmpty() { return this.editor.buffer.isEmpty(); }
  get running() { return this.#start !== undefined; }
  interrupt() {
    if (!this.running && !this.#approvals.pending) return false;
    this.#options.interrupt?.();
    this.#approvals.cancel();
    this.#finish();
    return true;
  }

  draw(buf: ScreenBuffer, r: Rect, ctx: AppContext) {
    this.#ctx = ctx;
    if (!r.height || !r.width) return;
    const statusY = r.y + r.height - 1;
    const sidebar = !this.#hidden && r.width >= 120 ? 36 : 0;
    const editorY = Math.max(r.y, statusY - this.editor.height(r.width - sidebar));
    const elapsed = this.#start === undefined ? undefined : this.#tick - this.#start;
    const t = this.transcript;
    drawStatus(buf, { ...r, y: statusY, height: 1 }, ctx, {
      mode: this.mode, agent: this.agent, model: this.modelFor(), branch: this.#options.branch,
      tokens: t.input + t.output, cost: t.cost, elapsed,
    });
    const body = { ...r, width: r.width - sidebar, height: editorY - r.y };
    if (sidebar) drawSidebar(buf, { ...body, x: r.x + body.width, width: sidebar }, ctx, t, this.#chain,
      this.#options.getMcpStatus);
    body.height -= this.#approvals.draw(buf, body, ctx);
    if (elapsed !== undefined && body.height > 0) {
      const line = `${spinnerFrame('ledger', elapsed)} working ${((ctx.now() - this.#start!) / 1000).toFixed(1)}s · esc to interrupt`;
      buf.write(r.x, r.y + --body.height, line, ctx.palette.style('running'), body.width);
    }
    if (!t.items.length && !this.running && body.height > 0) this.#drawHome(buf, body, ctx);
    else {
      this.#home?.hide();
      this.#messages.draw(buf, body, ctx);
    }
    const cursor = this.editor.draw(buf, { ...body, y: editorY, height: statusY - editorY }, ctx.palette);
    if (this.#extensions && !this.#approvals.pending) {
      const { trigger, rows, selected } = this.#extensions;
      const prefix = trigger.kind === 'agent' ? '@@' : '/';
      const lines = rows.map((item, index) => [{ text: `${prefix}${item.label}  ${item.detail}`,
        style: ctx.palette.style('textPrimary', { inverse: index === selected }) }]);
      const height = Math.min(lines.length, body.height);
      const area = { ...body, height, y: editorY - height };
      buf.fill(area, ' ');
      drawText(buf, area, lines, { ellipsis: true });
    }
    if (ctx.dialogs.isOpen && this.#dialogLabel && editorY < statusY) {
      buf.fill({ ...body, y: editorY, height: 1 }, ' ');
      buf.write(r.x, editorY, `❯ ${this.#dialogLabel} `, ctx.palette.style('accent'), body.width);
    }
    this.#cursor = this.#approvals.pending || editorY >= statusY ? null : cursor;
    if (this.#messages.scroll.follow) ctx.motion.resumeAll();
    else ctx.motion.pauseAll();
  }

  #drawHome(buf: ScreenBuffer, body: Rect, ctx: AppContext) {
    const model = this.modelFor();
    if (!this.#home || ctx.palette !== this.#homePalette || model !== this.#homeModel) {
      this.#home?.hide();
      this.#homePalette = ctx.palette;
      this.#homeModel = model;
      this.#home = new HomeScene({ animator: ctx.motion, motion: ctx.motionMode, palette: ctx.palette,
        unicode: ctx.caps.unicode, requestRender: ctx.requestRender,
        info: { version: pkg.version, model, cwdLabel: this.#cwdLabel } });
    }
    this.#home.show(ctx.now());
    this.#home.draw(buf, body);
  }

  #begin() {
    this.#chain = undefined;
    this.#home?.setActivity(true);
    this.#home?.hide();
    this.#start = this.#ctx?.now() ?? 0;
    this.#tick = this.#start;
    this.#ctx?.motion.register('working', 12, time => { this.#tick = time; });
  }

  #finish() {
    this.#home?.setActivity(false);
    this.#start = undefined;
    this.#ctx?.motion.unregister('working');
    this.#approvals.cancel();
    this.transcript.finish();
    this.#ctx?.requestRender();
  }

  ask(q: Question) {
    this.#ctx?.requestRender();
    return this.#approvals.question(q);
  }

  approve(req: ApprovalRequest) {
    this.#ctx?.requestRender();
    return this.#approvals.ask(req);
  }

  apply(e: AgentEvent) {
    this.transcript.apply(e);
    this.#chain = undefined;
    if (e.type === 'turn.start' && !this.running) this.#begin();
    if (e.type === 'verify.end' && e.verdict) {
      this.#home?.celebrate(e.verdict === 'pass' ? 'pass' : 'failure', this.#ctx?.now() ?? 0);
    }
    // A submitted turn is not ready for undo until runTurn finishes its snapshot and ledger check.
    if (e.type === 'session.end' || (e.type === 'turn.end' && !this.#busy)) this.#finish();
    if (e.type === 'tool.approval') {
      const { tool, callId, decision } = e;
      if (decision === 'pending') {
        const card = this.transcript.items.findLast(item => item.kind === 'tool' && item.callId === callId);
        const input = card?.kind === 'tool' ? card.input : {};
        const target = isRecord(input) ? String(input.command ?? input.path ?? input.url ?? '') : '';
        void this.approve({ tool, callId, input, target, title: tool, reason: e.reason ?? '' });
      } else this.#approvals.resolve(callId, decision);
    }
    this.#ctx?.requestRender();
  }
}

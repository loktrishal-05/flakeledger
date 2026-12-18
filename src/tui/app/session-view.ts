import { expandCommand, type Command } from '../../agent/commands.ts';
import { commandOutput } from '../../agent/tools/bash.ts';
import { TextBuffer } from './editor/buffer.ts';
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
import { sliceByWidth, stringWidth } from '../term/width.ts';
import { loadThemes, resolveTheme } from '../theme/load.ts';
import { Palette } from '../theme/palette.ts';
import { drawBox } from '../ui/box.ts';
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
  mode?: Mode; agent?: string; model?: string; branch?: string; hidden?: boolean; scrollSpeed?: number;
  cwd?: string;
  modelPinned?: boolean;
  runShell?: typeof commandOutput;
  commands?: Command[];
  agents?: AgentDefinition[];
  runTurn(prompt: string, files: string[], turn?: { agent?: string; model?: string }): unknown;
  interrupt?(): void;
  onCommand?(name: string, args: string): unknown;
  onMode?(mode: Mode): void;
  onModel?(ref: string): void;
  onHelp?(ctx: AppContext): void;
  onPalette?(ctx: AppContext): void;
  onNew?(): unknown;
  onSessions?(): unknown;
  onCompact?(): unknown;
  onVerify?(): unknown;
  getMcpStatus?(): McpStatus[] | undefined;
};

const commands = '/help  /clear  /mode plan|build|auto  /model <ref>  /theme <id>  /sessions  /new  /compact  /verify  /mcp  /exit';
export function showDialog(ctx: AppContext, title: string, text: string) {
  ctx.openDialog({
    draw(buf, r) {
      buf.fill(r, ' ', ctx.palette.style('surface'));
      const inner = drawBox(buf, r, { border: 'round', title: [{ text: title }] });
      drawText(buf, inner, wrap(text, inner.width).map(text => [{ text, style: ctx.palette.style('textPrimary') }]));
    },
    handle(e) {
      if (e.type === 'key') ctx.closeDialog();
      return true;
    },
  });
}

function confirmShell(ctx: AppContext, commands: string[]) {
  return new Promise<boolean>(resolve => {
    let visible = false;
    ctx.openDialog({
      draw(buf, r) {
        buf.fill(r, ' ', ctx.palette.style('surface'));
        const lines = wrap(JSON.stringify(commands), r.width, { hard: true });
        visible = r.width >= 25 && lines.length < r.height;
        const question = visible ? 'Run shell commands? [y/n]' : 'Resize to review or press n';
        drawText(buf, r, [question, ...lines].map(text => [{ text, style: ctx.palette.style('textPrimary') }]));
      },
      handle(event) {
        if (event.type !== 'key') return true;
        const yes = visible && event.text === 'y';
        if (yes || event.text === 'n' || event.name === 'escape') {
          ctx.closeDialog();
          resolve(yes);
        }
        return true;
      },
    });
  });
}

export class SessionView implements View {
  transcript = new Transcript();
  #messages = new TranscriptView(this.transcript);
  readonly #options: SessionOptions;
  readonly #approvals = new Approvals();
  readonly editor = { text: '', height: 1 };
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
    if (hook) hook(ctx);
    else showDialog(ctx, palette ? 'Commands' : 'Help', `${commands}\n\nTab: agent   Esc: interrupt   Ctrl+X D: details   Ctrl+X B: sidebar\nAny key to close`);
  }

  #selectAgent(id: string) {
    const agent = this.#options.agents?.find(entry => entry.id === id);
    this.mode = id === 'build' ? this.#requestedMode : restrictMode(this.#requestedMode, agent?.mode ?? 'plan');
    this.agent = id;
    this.#options.onMode?.(this.mode);
  }

  #suggestions() {
    if (!this.editor.text.startsWith('/') && !this.editor.text.startsWith('@@')) return;
    const buffer = new TextBuffer();
    buffer.insert(this.editor.text);
    const trigger = detectTrigger(buffer);
    const completer = slashCompleter(this.#options.commands ?? [], this.#options.agents);
    return { buffer, trigger, completer, rows: completer.suggest(buffer) };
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

  #command(prompt: string, ctx: AppContext) {
    const [name = '', ...words] = prompt.slice(1).split(/\s+/);
    const args = words.join(' ');
    const hooks = this.#options;
    switch (name) {
      case 'help': return this.#help(ctx);
      case 'exit': return ctx.exit();
      case 'clear':
        this.transcript.clearMessages();
        this.#messages = new TranscriptView(this.transcript);
        return;
      case 'mode':
        if (args !== 'plan' && args !== 'build' && args !== 'auto') throw new Error('Use /mode plan|build|auto');
        this.#requestedMode = args;
        return this.#selectAgent(this.agent);
      case 'model':
        if (!args) throw new Error('Use /model provider/model');
        hooks.onModel?.(args);
        this.model = args;
        this.#modelPinned = true;
        return;
      case 'theme': {
        const { theme, warning } = resolveTheme(args, loadThemes().themes);
        if (warning) throw new Error(warning);
        ctx.palette = new Palette(theme, ctx.caps);
        return;
      }
      case 'new': return hooks.onNew ? hooks.onNew() : this.reset();
      case 'sessions': if (hooks.onSessions) return hooks.onSessions(); break;
      case 'compact': if (hooks.onCompact) return hooks.onCompact(); break;
      case 'verify': if (hooks.onVerify) return hooks.onVerify(); break;
      case 'mcp': {
        const servers = hooks.getMcpStatus?.();
        const lines = servers?.map(s => `${s.name}  ${s.error ?? s.status}  ${s.tools} tools`);
        return showDialog(ctx, 'MCP servers', lines?.join('\n') || (servers ? 'Connecting…' : 'none configured'));
      }
    }
    const custom = hooks.commands?.find(cmd => cmd.name === name && !cmd.warning);
    if (custom) return this.#custom(custom, prompt.slice(name.length + 1).trimStart(), ctx);
    if (hooks.onCommand) return hooks.onCommand(name, args);
    throw new Error(`Unavailable command: /${name}`);
  }

  async #submit(ctx: AppContext) {
    const prompt = this.editor.text.trim();
    if (!prompt || this.#busy || this.running) return;
    this.editor.text = '';
    this.#busy = true;
    const command = prompt.startsWith('/');
    try {
      if (command) {
        const result = this.#command(prompt, ctx);
        if (result) await result;
      } else {
        this.#begin();
        this.#messages.scroll.scrollToBottom();
        const mention = prompt.startsWith('@@') ? prompt.indexOf(' ') : -1;
        const id = mention > 2 ? prompt.slice(2, mention) : undefined;
        const selected = this.#options.agents?.some(agent => agent.id === id);
        const result = selected ? this.#options.runTurn(prompt.slice(mention + 1).trimStart(), [], { agent: id })
          : this.#options.runTurn(prompt, []);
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
    switch (name) {
      case 'app.palette': this.#help(ctx, true); break;
      case 'app.help': this.#help(ctx); break;
      case 'sidebar.toggle': this.#hidden = !this.#hidden; break;
      case 'input.submit': void this.#submit(ctx); break;
      case 'agent.cycle': {
        const suggestions = this.#suggestions();
        const first = suggestions?.rows[0];
        if (first && suggestions) {
          suggestions.completer.accept(suggestions.buffer, first);
          this.editor.text = suggestions.buffer.text();
          return true;
        }
        if (this.running) return true;
        const ids = this.#options.agents?.map(agent => agent.id) ?? ['build', 'plan'];
        this.#selectAgent(ids[(ids.indexOf(this.agent) + 1) % ids.length]!);
        break;
      }
      default: return this.#messages.action(name);
    }
    return true;
  }

  handle(event: InputEvent) {
    if (this.#approvals.pending) this.#approvals.handle(event);
    else if (event.type === 'mouse') return this.#messages.handle(event, this.#options.scrollSpeed);
    else if (event.type === 'paste') this.editor.text += event.text.replaceAll(/[\r\n]/g, ' ');
    else if (event.type === 'key' && event.name === 'backspace') this.editor.text = [...this.editor.text].slice(0, -1).join('');
    else if (event.type === 'key' && event.text) this.editor.text += event.text;
    else return false;
    return true;
  }

  setChain(chain: Chain) { this.#chain = chain; this.#ctx?.requestRender(); }
  cursor() { return this.#cursor; }
  promptEmpty() { return !this.editor.text; }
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
    const editorY = Math.max(r.y, statusY - this.editor.height);
    const elapsed = this.#start === undefined ? undefined : this.#tick - this.#start;
    const t = this.transcript;
    drawStatus(buf, { ...r, y: statusY, height: 1 }, ctx, {
      mode: this.mode, agent: this.agent, model: this.modelFor(), branch: this.#options.branch,
      tokens: t.input + t.output, cost: t.cost, elapsed,
    });
    const sidebar = !this.#hidden && r.width >= 120 ? 36 : 0;
    const body = { ...r, width: r.width - sidebar, height: editorY - r.y };
    if (sidebar) drawSidebar(buf, { ...body, x: r.x + body.width, width: sidebar }, ctx, t, this.#chain,
      this.#options.getMcpStatus);
    this.#cursor = null;
    if (editorY < statusY) {
      const width = Math.max(0, body.width - 3);
      const text = sliceByWidth(this.editor.text, Math.max(0, stringWidth(this.editor.text) - width), width);
      buf.write(r.x, editorY, `❯ ${text}`, ctx.palette.style('accent'), body.width);
      if (!this.#approvals.pending) this.#cursor = { x: r.x + Math.min(body.width - 1, 2 + stringWidth(text)), y: editorY };
    }
    const { trigger, rows = [] } = this.#suggestions() ?? {};
    for (const item of rows.reverse()) {
      if (body.height <= 1) break;
      buf.write(body.x, body.y + --body.height, `${trigger?.kind === 'agent' ? '@@' : '/'}${item.label}  ${item.detail}`,
        ctx.palette.style('textMuted'), body.width);
    }
    body.height -= this.#approvals.draw(buf, body, ctx);
    if (elapsed !== undefined && body.height > 0) {
      const line = `${spinnerFrame('ledger', elapsed)} working ${((ctx.now() - this.#start!) / 1000).toFixed(1)}s · esc to interrupt`;
      buf.write(r.x, r.y + --body.height, line, ctx.palette.style('running'), body.width);
    }
    if (!t.items.length && body.height) {
      buf.write(body.x, body.y, 'FlakeLedger · Type a prompt or /help', ctx.palette.style('textMuted'), body.width);
    }
    this.#messages.draw(buf, body, ctx);
    if (this.#messages.scroll.follow) ctx.motion.resumeAll();
    else ctx.motion.pauseAll();
  }

  #begin() {
    this.#start = this.#ctx?.now() ?? 0;
    this.#tick = this.#start;
    this.#ctx?.motion.register('working', 12, time => { this.#tick = time; });
  }

  #finish() {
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
    if (e.type === 'turn.start') this.#begin();
    if (e.type === 'turn.end' || e.type === 'session.end') this.#finish();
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

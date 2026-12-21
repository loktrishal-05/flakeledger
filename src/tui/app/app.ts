import { join } from 'node:path';
import { configDir } from '../../config/paths.ts';
import { DialogStack } from './dialogs/stack.ts';
import { PassThrough } from 'node:stream';
import type { FlakeConfig } from '../../config/schema.ts';
import { ScreenBuffer } from '../term/buffer.ts';
import { detectCapabilities, type Capabilities } from '../term/caps.ts';
import { Keymap } from '../term/keymap.ts';
import { InputDecoder, type InputEvent } from '../term/keys.ts';
import { installRestore } from '../term/lifecycle.ts';
import { Renderer } from '../term/renderer.ts';
import { attachInput } from '../term/stdin.ts';
import { VirtualTerminal } from '../term/virtual.ts';
import { loadThemes, resolveTheme } from '../theme/load.ts';
import { Animator, resolveMotion } from '../theme/motion.ts';
import { Palette, symbols } from '../theme/palette.ts';
import { ToastQueue } from '../ui/toast.ts';
import type { AppContext, View } from './view.ts';

type Clock = { now(): number; schedule(fn: () => void, delay: number): () => void };
type Options = {
  stdout: { columns: number; rows: number; on(name: 'resize', fn: () => void): unknown; off(name: 'resize', fn: () => void): unknown } & { write(s: string): unknown };
  stdin: Parameters<typeof attachInput>[0] & { pause(): unknown };
  env: NodeJS.ProcessEnv; config: FlakeConfig; caps: Capabilities; root: View; clock?: Clock;
};
const realtime: Clock = {
  now: Date.now,
  schedule(fn, delay) {
    const timer = setTimeout(fn, delay);
    return () => clearTimeout(timer);
  },
};
const emptyRoot: View = { draw() {}, handle: () => false };

function presentation({ env, caps }: Options, now: () => number, config: FlakeConfig, cwd = process.cwd()) {
  const { themes } = loadThemes({ dirs: [join(configDir(), 'themes'), join(cwd, '.flakeledger', 'themes')] });
  const { theme } = resolveTheme(config.theme ?? 'night-shift', themes);
  const motionMode = resolveMotion({ config: config.motion, env, caps });
  return { themes, theme, palette: new Palette(theme, caps), motionMode, motion: new Animator({ motion: motionMode, now }) };
}

export class TuiApp {
  readonly ctx: AppContext;
  readonly #options: Options;
  readonly #renderer: Renderer;
  readonly #done = Promise.withResolvers<number>();
  #cleanup?: () => void;
  #cancel?: () => void;
  #due = Infinity;
  #last = -Infinity;
  #interrupted = -Infinity;
  #dirty = false;
  frames = 0;

  constructor(options: Options) {
    this.#options = options;
    const { stdout, config, caps, clock = realtime } = options;
    const now = () => clock.now();
    const { preferences } = options.root;
    const appearance = presentation(options, now, { ...config, ...preferences?.config }, preferences?.cwd);
    this.#renderer = new Renderer({ write: s => stdout.write(s), caps });
    this.ctx = {
      caps, now, ...appearance, symbols: symbols(caps),
      keymap: new Keymap(config.keybinds), toasts: new ToastQueue(),
      requestRender: () => { this.#dirty = true; this.#schedule(now()); },
      dialogs: new DialogStack(), recent: [],
      exit: code => this.stop(code),
    };
  }

  start(root?: View) {
    const { stdin, stdout, clock, caps } = this.#options;
    if (this.#cleanup) return this.#done.promise;
    if (root) this.#options.root = root;
    const restore = clock ? () => this.#renderer.stop() :
      installRestore(this.#renderer, { process, onSignal: code => this.stop(code) });
    const resize = () => {
      caps.width = stdout.columns;
      caps.height = stdout.rows;
      this.ctx.requestRender();
    };
    let detach: (() => void) | undefined;
    this.#cleanup = () => {
      stdout.off('resize', resize);
      detach?.();
      stdin.pause();
      restore();
    };
    try {
      this.#renderer.start({ mouse: true });
      detach = attachInput(stdin, events => events.forEach(e => this.dispatch(e)));
      stdout.on('resize', resize);
      this.#dirty = true;
      this.#tick();
    } catch (error) {
      this.stop(1);
      throw error;
    }
    return this.#done.promise;
  }

  stop(code = 0) {
    if (!this.#cleanup) return;
    const cleanup = this.#cleanup;
    this.#cleanup = undefined;
    this.#cancel?.();
    try { this.#options.root.interrupt?.(); } finally { cleanup(); }
    this.#done.resolve(code);
  }

  dispatch(event: InputEvent) {
    if (!this.#cleanup) return;
    const { ctx } = this;
    const { root } = this.#options;
    if (ctx.dialogs.isOpen) {
      ctx.dialogs.handle(event);
      return ctx.requestRender();
    }
    const { action, pending } = ctx.keymap.handle(event, ctx.now());
    if (pending) return;
    if (action === 'app.exit') {
      if (event.type === 'key' && event.name === 'd') {
        if (root.promptEmpty?.() !== false) this.stop();
      } else if (ctx.now() - this.#interrupted <= 2000 || !root.interrupt?.()) this.stop();
      else this.#interrupted = ctx.now();
    } else if ((action && root.action?.(action, ctx)) || root.handle(event, ctx, action)) ctx.requestRender();
  }

  #tick() {
    this.#due = Infinity;
    const { motion, now, toasts } = this.ctx;
    const time = now();
    const animated = motion.frameDue(time);
    if (this.#dirty || animated || time >= this.#expiry) {
      this.#dirty = false;
      this.#last = time;
      this.#draw(time);
      this.#expiry = Math.min(...toasts.active(time).map(t => t.expires));
    }
    this.#schedule(motion.idle() ? this.#expiry : Math.min(time + 17, this.#expiry));
  }

  #expiry = Infinity;
  #draw(time: number) {
    const { ctx } = this;
    const { width, height } = ctx.caps;
    const rect = { x: 0, y: 0, width, height };
    const buf = new ScreenBuffer(width, height);
    const { root } = this.#options;
    root.draw(buf, rect, ctx);
    ctx.dialogs.draw(buf, rect, ctx.palette);
    const { palette } = ctx;
    const rows = root.approving || ctx.dialogs.isOpen ? 0 : Math.min(height, ctx.toasts.active(time).length);
    ctx.toasts.draw(buf, { ...rect, y: Math.max(0, height - rows - 2), height: rows }, time, {
      info: palette.style('accent'), success: palette.style('pass'), warn: palette.style('blocked'), error: palette.style('failure'),
    });
    this.#renderer.frame(buf, ctx.dialogs.isOpen ? undefined : root.cursor?.() ?? undefined);
    this.frames++;
  }

  static headless(width: number, height: number, root: View = emptyRoot, config: FlakeConfig = {}) {
    const terminal = new VirtualTerminal(width, height);
    const output: string[] = [];
    const stdin = new PassThrough();
    const stdout = Object.assign(new PassThrough(), { columns: width, rows: height });
    stdout.setEncoding('utf8').on('data', (text: string) => { output.push(text); terminal.write(text); });
    let time = 0;
    let task: { at: number; fn(): void } | undefined;
    const clock: Clock = {
      now: () => time,
      schedule(fn, delay) {
        task = { at: time + delay, fn };
        return () => { task = undefined; };
      },
    };
    const env = { COLORTERM: 'truecolor' };
    const caps = detectCapabilities({ env, columns: width, rows: height, isTTY: true, platform: process.platform });
    const app = new TuiApp({ stdout, stdin, env, config, caps, root, clock });
    return Object.assign(app, {
      terminal, output, pending: () => !!task,
      input(text: string) {
        const decoder = new InputDecoder();
        for (const event of [...decoder.feed(text), ...decoder.flush()]) app.dispatch(event);
      },
      advance(ms = 17) {
        const end = time + ms;
        while (task && task.at <= end) {
          const { at, fn } = task;
          time = at;
          task = undefined;
          fn();
        }
        time = end;
      },
      resize(columns: number, rows: number) {
        terminal.buffer.resize(columns, rows);
        Object.assign(stdout, { columns, rows }).emit('resize');
      },
    });
  }

  #schedule(time: number) {
    const due = Math.max(time, this.#last + 17);
    if (!this.#cleanup || due >= this.#due) return;
    this.#cancel?.();
    this.#due = due;
    this.#cancel = (this.#options.clock ?? realtime).schedule(() => this.#tick(), Math.max(0, due - this.ctx.now()));
  }
}

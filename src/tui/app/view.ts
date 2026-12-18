import type { Rect, ScreenBuffer } from '../term/buffer.ts';
import type { Capabilities } from '../term/caps.ts';
import type { Keymap } from '../term/keymap.ts';
import type { InputEvent } from '../term/keys.ts';
import type { DialogStack } from './dialogs/stack.ts';
import type { Theme } from '../theme/tokens.ts';
import type { Animator, Motion } from '../theme/motion.ts';
import type { Palette, symbols } from '../theme/palette.ts';
import type { ToastQueue } from '../ui/toast.ts';

export type View = {
  readonly preferences?: { cwd?: string; config?: Pick<import('../../config/schema.ts').FlakeConfig, 'theme' | 'motion'> };
  readonly approving?: boolean;
  draw(buf: ScreenBuffer, rect: Rect, ctx: AppContext): void;
  handle(event: InputEvent, ctx: AppContext, action?: string): boolean;
  cursor?(): { x: number; y: number } | null;
  action?(name: string, ctx: AppContext): boolean;
  interrupt?(): boolean;
  promptEmpty?(): boolean;
};

export type AppContext = {
  palette: Palette;
  symbols: ReturnType<typeof symbols>;
  caps: Capabilities;
  motion: Animator;
  keymap: Keymap;
  toasts: ToastQueue;
  now(): number;
  requestRender(): void;
  dialogs: DialogStack;
  recent: string[];
  themes: ReadonlyMap<string, Theme>;
  theme: Theme;
  motionMode: Motion;
  exit(code?: number): void;
};

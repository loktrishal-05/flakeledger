import type { Rect, ScreenBuffer } from '../term/buffer.ts';
import type { Capabilities } from '../term/caps.ts';
import type { Keymap } from '../term/keymap.ts';
import type { InputEvent } from '../term/keys.ts';
import type { Animator } from '../theme/motion.ts';
import type { Palette, symbols } from '../theme/palette.ts';
import type { ToastQueue } from '../ui/toast.ts';

export type View = {
  draw(buf: ScreenBuffer, rect: Rect, ctx: AppContext): void;
  handle(event: InputEvent, ctx: AppContext): boolean;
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
  openDialog(view: View): void;
  closeDialog(): void;
  exit(code?: number): void;
};

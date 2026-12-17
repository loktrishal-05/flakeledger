import type { Style } from "../term/buffer.ts";
export type { Style };

export function merge(a: Style = {}, b: Style = {}): Style {
  return { ...a, ...b };
}

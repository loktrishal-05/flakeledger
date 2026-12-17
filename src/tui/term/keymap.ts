import type { InputEvent } from "./keys.ts";

type Bindings = Record<string, string | string[]>;
export const DEFAULT_KEYBINDS: Bindings = {
  "app.exit": ["ctrl+c", "ctrl+d"],
  "app.palette": "ctrl+p",
  "app.help": "f1",
  "session.new": "<leader>n",
  "session.list": "<leader>l",
  "session.interrupt": "escape",
  "session.undo": "<leader>u",
  "session.redo": "<leader>r",
  "session.compact": "<leader>c",
  "model.list": "<leader>m",
  "agent.cycle": "tab",
  "theme.list": "<leader>t",
  "sidebar.toggle": "<leader>b",
  "editor.open": "<leader>e",
  "input.submit": "enter",
  "input.newline": ["shift+enter", "ctrl+j", "alt+enter"],
  "input.history.prev": "up",
  "input.history.next": "down",
  "messages.page.up": "pageup",
  "messages.page.down": "pagedown",
  "messages.first": "ctrl+home",
  "messages.last": "ctrl+end",
  "tool.details": "<leader>d",
  "diff.view": "<leader>v",
};

const modifiers = ["ctrl", "alt", "shift", "meta"] as const;

export function parseBinding(binding: string, leader = "ctrl+x"): string[] {
  const expanded = binding.toLowerCase().replace("<leader>", leader.toLowerCase() + " ").trim();
  if (!expanded || expanded === "none") return [];
  return expanded.split(/\s+/).map(step => {
    const parts = step.split("+");
    const name = parts.pop()!;
    return [...modifiers.filter(m => parts.includes(m)), name].join("+");
  });
}

type Result = { action?: string; pending: boolean };

export class Keymap {
  private readonly actions = new Map<string, string[]>();
  private readonly prefixes = new Set<string>();
  private readonly timeout: number;
  private prefix = "";
  private expires = 0;

  constructor(bindings: Bindings = {}, { leader = "ctrl+x", chordTimeoutMs = 1500 } = {}) {
    this.timeout = chordTimeoutMs;
    for (const [action, values] of Object.entries({ ...DEFAULT_KEYBINDS, ...bindings })) {
      for (const value of [values].flat()) {
        const steps = parseBinding(value, leader);
        if (!steps.length) continue;
        const binding = steps.join(" ");
        if (steps.length > 1) this.prefixes.add(steps[0]!);
        const names = this.actions.get(binding) ?? [];
        if (!names.includes(action)) names.push(action);
        this.actions.set(binding, names);
      }
    }
  }

  handle(event: InputEvent, now: number): Result {
    if (now >= this.expires) this.prefix = "";
    if (event.type !== "key") return { pending: !!this.prefix };
    const step = [...modifiers.filter(m => event[m]), event.name].join("+");
    if (this.prefix) {
      const action = this.actions.get(this.prefix + " " + step)?.at(-1);
      this.prefix = "";
      if (action) return { action, pending: false };
    }
    if (this.prefixes.has(step)) {
      this.prefix = step;
      this.expires = now + this.timeout;
      return { pending: true };
    }
    const action = this.actions.get(step)?.at(-1);
    return action ? { action, pending: false } : { pending: false };
  }

  describe(action: string): string {
    return [...this.actions].filter(([, names]) => names.includes(action))
      .map(([binding]) => binding.replaceAll(/\b\w/g, c => c.toUpperCase())).join(" / ");
  }

  conflicts(): { binding: string; actions: string[] }[] {
    return [...this.actions].filter(([, names]) => names.length > 1)
      .map(([binding, names]) => ({ binding, actions: [...names] }));
  }
}

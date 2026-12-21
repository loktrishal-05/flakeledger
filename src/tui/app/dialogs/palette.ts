import { Keymap } from "../../term/keymap.ts";
import { SelectDialog } from "./select.ts";

export type Command = {
  id: string; title: string; description?: string;
  group: "Session" | "Agent" | "Model" | "View" | "System";
  keybind?: string; run: () => void | Promise<void>;
};

export class CommandPalette extends SelectDialog<string> {
  readonly recent: string[];
  readonly #commands: Map<string, Command>;
  readonly #recentIds: string[];
  #completion?: Promise<void>;

  constructor(commands: readonly Command[], keymap = new Keymap(), recent: string[] = [], unicode = true) {
    const byId = new Map(commands.map(command => [command.id, command]));
    const ids = [...new Set(recent)].filter(id => byId.has(id)).slice(0, 5);
    const ordered = [...ids.map(id => byId.get(id)!), ...commands.filter(c => !ids.includes(c.id))];
    super({ title: "Command palette", placeholder: "Filter commands", unicode,
      items: ordered.map(c => ({
        value: c.id, label: c.title, detail: c.description,
        group: ids.includes(c.id) ? "Recent" : c.group,
        keybind: keymap.describe(c.keybind ?? c.id).toLowerCase(),
      })) });
    this.recent = recent;
    this.#commands = byId;
    this.#recentIds = ids;
  }

  get completion(): Promise<void> {
    return this.#completion ??= this.result.then(async id => {
      if (id === undefined) return;
      this.recent.splice(0, this.recent.length, id, ...this.#recentIds.filter(other => other !== id).slice(0, 4));
      await this.#commands.get(id)!.run();
    });
  }
}

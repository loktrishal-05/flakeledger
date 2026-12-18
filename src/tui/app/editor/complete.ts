import { builtins, type Command } from "../../../agent/commands.ts";
import { graphemes, type TextBuffer } from "./buffer.ts";

export type Trigger = { kind: "file" | "command" | "agent"; query: string; start: number };
export type Match = { item: string; score: number; positions: number[] };
type Sources = {
  files: () => string[];
  commands: () => { name: string; description: string }[];
  agents: () => { id: string; description: string }[];
  match?: (query: string, items: string[]) => Match[];
};
export type Completion = { label: string; detail: string; positions: number[] };

export function detectTrigger(buffer: TextBuffer): Trigger | undefined {
  const { line, col } = buffer.cursor;
  const parts = graphemes(buffer.line()).slice(0, col);
  const prefix = parts.join("");
  if (line === 0 && parts[0] === "/" && !/\s/u.test(prefix)) {
    return { kind: "command", query: prefix.slice(1), start: 0 };
  }
  for (let i = parts.length - 1; i >= 0; i--) {
    if (/\s/u.test(parts[i]!)) break;
    if (parts[i] !== "@") continue;
    const query = parts.slice(i + 1).join("");
    if (parts[i - 1] === "@") return { kind: "agent", query, start: i - 1 };
    return { kind: "file", query, start: i };
  }
  return undefined;
}

// Match positions are grapheme indices in the displayed label.
export function substringMatch(query: string, items: string[]): Match[] {
  const needle = graphemes(query.toLowerCase());
  return items.flatMap(item => {
    const parts = graphemes(item).map(part => part.toLowerCase());
    const start = needle.length ? parts.findIndex((_, i) => needle.every((part, j) => part === parts[i + j])) : 0;
    if (start < 0) return [];
    // A match at the start of a path segment or word (src/add.ts for "ad") beats one inside a word (README).
    const boundary = start === 0 || /[\\/._\-\s]/u.test(parts[start - 1]!);
    return [{ item, score: (boundary ? 1000 : 0) - start, positions: needle.map((_, i) => start + i) }];
  });
}

export function slashCompleter(commands: Command[], agents: ReturnType<Sources['agents']> = []) {
  const items = builtins.map(name => ({ name, description: "Built-in" }));
  return new Completer({
    files: () => [], agents: () => agents,
    commands: () => [...items, ...commands.filter(cmd => !cmd.warning)],
  });
}

export class Completer {
  private readonly sources: Sources;

  constructor(sources: Sources) { this.sources = sources; }

  suggest(buffer: TextBuffer): Completion[] {
    const trigger = detectTrigger(buffer);
    if (!trigger) return [];
    const items = this.items(trigger.kind);
    const matches = (this.sources.match ?? substringMatch)(trigger.query, [...items.keys()]);
    return matches.filter(({ item }) => items.has(item)).sort((a, b) => b.score - a.score).slice(0, 8)
      .map(({ item, positions }) => ({ label: item, detail: items.get(item)!, positions }));
  }

  accept(buffer: TextBuffer, row: Completion): void {
    const trigger = detectTrigger(buffer);
    if (!trigger) return;
    const { line, col } = buffer.cursor;
    const end = trigger.kind === "command" ? graphemes(buffer.line()).length : col;
    let inserted = row.label;
    if (trigger.kind === "file" && /[\s"]/u.test(inserted)) {
      inserted = '"' + inserted.replaceAll("\\", "\\\\").replaceAll('"', '\\"') + '"';
    }
    const marker = { file: "@", command: "/", agent: "@@" }[trigger.kind];
    buffer.replace({ line, col: trigger.start }, { line, col: end }, marker + inserted + " ");
  }

  private items(kind: Trigger["kind"]): Map<string, string> {
    if (kind === "file") return new Map(this.sources.files().map(file => [file, ""]));
    if (kind === "command") return new Map(this.sources.commands().map(({ name, description }) => [name, description]));
    return new Map(this.sources.agents().map(({ id, description }) => [id, description]));
  }
}

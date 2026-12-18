import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { environmentSecrets, scrub } from "../../../ledger.ts";

type Entry = { text: string; at: string };

export function readEntries(file: string): Entry[] {
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  return text.split("\n").flatMap(line => {
    try {
      const entry = JSON.parse(line) as Partial<Entry> | null;
      return typeof entry?.text === "string" && typeof entry.at === "string"
        ? [{ text: entry.text, at: entry.at }] : [];
    } catch {
      return [];
    }
  });
}

export function writeEntries(file: string, entries: Entry[]): void {
  const temp = file + "." + randomUUID() + ".tmp";
  mkdirSync(dirname(file), { recursive: true });
  const secrets = environmentSecrets();
  const lines = entries.map(({ text, at }) => JSON.stringify({ text: scrub(text, secrets), at }) + "\n");
  writeFileSync(temp, lines.join(""), {
    encoding: "utf8", flag: "wx", mode: 0o600,
  });
  try {
    renameSync(temp, file);
  } catch (error) {
    try { unlinkSync(temp); } catch { /* Preserve the rename error. */ }
    throw error;
  }
}

export class PromptHistory {
  private readonly file?: string;
  private readonly max: number;
  private entries: Entry[];
  private index?: number;
  private draft = "";

  constructor(file?: string, max = 500) {
    if (!Number.isSafeInteger(max) || max < 0) throw new RangeError("Invalid history size");
    this.file = file;
    this.max = max;
    const entries = file ? readEntries(file) : [];
    this.entries = entries.slice(Math.max(0, entries.length - max));
  }

  push(text: string): void {
    if (this.max && text && this.entries.at(-1)?.text !== text) {
      const entries = [...this.entries, { text, at: new Date().toISOString() }].slice(-this.max);
      if (this.file) writeEntries(this.file, entries);
      this.entries = entries;
    }
    this.reset();
  }

  prev(current: string): string | undefined {
    if (!this.entries.length) return undefined;
    if (this.index === undefined) this.draft = current;
    this.index = Math.max(0, (this.index ?? this.entries.length) - 1);
    return this.entries[this.index]!.text;
  }

  next(): string | undefined {
    if (this.index === undefined) return undefined;
    const entry = this.entries[++this.index];
    if (entry) return entry.text;
    const draft = this.draft;
    this.reset();
    return draft;
  }

  search(prefix: string): string[] {
    return this.entries.filter(({ text }) => text.startsWith(prefix)).reverse().map(({ text }) => text);
  }

  reset(): void {
    this.index = undefined;
    this.draft = "";
  }
}

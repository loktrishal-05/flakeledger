import { readEntries, writeEntries } from "./history.ts";

export class DraftStash {
  private readonly file?: string;
  private entries: ReturnType<typeof readEntries>;

  constructor(file?: string) {
    this.file = file;
    this.entries = file ? readEntries(file).slice(0, 20) : [];
  }

  push(text: string): void {
    if (text) this.save([{ text, at: new Date().toISOString() }, ...this.entries].slice(0, 20));
  }

  list(): string[] {
    return this.entries.map(({ text }) => text);
  }

  pop(index: number): string | undefined {
    const entry = this.entries[index];
    if (!entry) return undefined;
    this.save(this.entries.filter((_, i) => i !== index));
    return entry.text;
  }

  private save(entries: ReturnType<typeof readEntries>): void {
    if (this.file) writeEntries(this.file, entries);
    this.entries = entries;
  }
}

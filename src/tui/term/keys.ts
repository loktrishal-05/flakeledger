export type KeyEvent = {
  type: "key";
  name: string;
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
  meta: boolean;
  sequence: string;
  text?: string;
};

type MouseEvent = {
  type: "mouse";
  action: "down" | "up" | "wheel-up" | "wheel-down" | "move";
  x: number;
  y: number;
  button: number;
};

export type InputEvent = KeyEvent | MouseEvent | { type: "paste"; text: string }
  | { type: "focus"; focused: boolean } | { type: "resize" };

const esc = "\x1b";
const pasteEnd = esc + "[201~";
const segments = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const finals = new Map(Object.entries({
  A: "up", B: "down", C: "right", D: "left", H: "home", F: "end",
  P: "f1", Q: "f2", R: "f3", S: "f4", Z: "tab",
}));
const numbered = new Map(Object.entries({
  1: "home", 2: "insert", 3: "delete", 4: "end", 5: "pageup", 6: "pagedown",
  7: "home", 8: "end", 11: "f1", 12: "f2", 13: "f3", 14: "f4", 15: "f5",
  17: "f6", 18: "f7", 19: "f8", 20: "f9", 21: "f10", 23: "f11", 24: "f12",
}));
const controls = new Map([[13, "enter"], [9, "tab"], [8, "backspace"], [127, "backspace"], [27, "escape"]]);

function key(sequence: string, name = "unknown", bits = 0): KeyEvent {
  return { type: "key", sequence, name, shift: !!(bits & 1), alt: !!(bits & 2),
    ctrl: !!(bits & 4), meta: !!(bits & 40) };
}

function character(sequence: string, value: string, bits: number): KeyEvent {
  const code = value.codePointAt(0)!;
  const special = controls.get(code);
  if (special) return key(sequence, special, bits);
  if (code >= 1 && code <= 26) return key(sequence, String.fromCharCode(code + 96), bits | 4);
  if (code < 32 || !value.isWellFormed()) return key(sequence);
  const name = value === " " ? "space" : value.toLowerCase();
  const event = key(sequence, name, code >= 65 && code <= 90 ? bits | 1 : bits);
  if (!event.ctrl && !event.alt && !event.meta) event.text = value;
  return event;
}

function digits(value: string): boolean {
  return value.length > 0 && value.length <= 9 && [...value].every(c => c >= "0" && c <= "9");
}

function mouse(sequence: string, body: string, final: string): InputEvent {
  const fields = body.slice(1).split(";");
  if (fields.length !== 3 || !fields.every(digits)) return key(sequence);
  const [b = 0, x = 0, y = 0] = fields.map(Number);
  let action: MouseEvent["action"] = final === "m" ? "up" : "down";
  if (b & 32) action = "move";
  if (b & 64) action = b & 1 ? "wheel-down" : "wheel-up";
  return { type: "mouse", action, x, y, button: b & 3 };
}

function terminal(sequence: string): InputEvent {
  if (sequence === esc + "[I" || sequence === esc + "[O") {
    return { type: "focus", focused: sequence.endsWith("I") };
  }
  const final = sequence.slice(-1);
  const body = sequence.slice(2, -1);
  if (body.startsWith("<") && (final === "M" || final === "m")) return mouse(sequence, body, final);
  const fields = body ? body.split(";") : [];
  if (fields.length > 2 || !fields.every(digits)) return key(sequence);
  const [first = "", mods = "1"] = fields;
  const bits = Number(mods) - 1;
  if (bits < 0 || bits > 255) return key(sequence);
  if (final === "u") {
    const code = Number(first);
    return code <= 0x10ffff ? character(sequence, String.fromCodePoint(code), bits) : key(sequence);
  }
  if (final === "~") return key(sequence, numbered.get(first), bits);
  if (first && first !== "1") return key(sequence);
  return key(sequence, finals.get(final), final === "Z" ? bits | 1 : bits);
}

function sequenceLength(input: string): number {
  for (let i = 2; i < input.length; i++) {
    const code = input.charCodeAt(i);
    if (code < 32 || code > 126) return i;
    if (code >= 64) return i + 1;
  }
  return 0;
}

export class InputDecoder {
  private buffer = "";
  private pasting = false;
  private paste = "";

  pending(): boolean {
    return !this.pasting && this.buffer.length > 0;
  }

  feed(chunk: string): InputEvent[] {
    this.buffer += chunk;
    return this.drain(false);
  }

  flush(): InputEvent[] {
    return this.drain(true);
  }

  private drain(flush: boolean): InputEvent[] {
    const events: InputEvent[] = [];
    while (this.buffer) {
      const before = this.buffer;
      if (this.pasting) this.readPaste(events);
      else if (before.startsWith(esc + "[") || before.startsWith(esc + "O")) {
        this.readSequence(events, flush);
      } else this.readText(events, flush);
      if (before === this.buffer) break;
    }
    return events;
  }

  private readPaste(events: InputEvent[]): void {
    const end = this.buffer.indexOf(pasteEnd);
    if (end < 0) {
      const keep = Math.max(0, this.buffer.length - pasteEnd.length + 1);
      this.paste += this.buffer.slice(0, keep);
      this.buffer = this.buffer.slice(keep);
      return;
    }
    events.push({ type: "paste", text: (this.paste + this.buffer.slice(0, end)).replaceAll("\r\n", "\n") });
    this.paste = "";
    this.pasting = false;
    this.buffer = this.buffer.slice(end + pasteEnd.length);
  }

  private readSequence(events: InputEvent[], flush: boolean): void {
    const length = sequenceLength(this.buffer);
    if (!length && !flush && this.buffer.length < 128) return;
    const sequence = this.buffer.slice(0, length || this.buffer.length);
    this.buffer = this.buffer.slice(sequence.length);
    if (sequence === esc + "[200~") this.pasting = true;
    else events.push(terminal(sequence));
  }

  private readText(events: InputEvent[], flush: boolean): void {
    const alt = this.buffer.startsWith(esc);
    const input = this.buffer.slice(alt ? 1 : 0);
    if (!input && !flush) return;
    const code = input.charCodeAt(0);
    if (!input || code < 32 || code === 127) {
      const sequence = this.buffer.slice(0, alt ? 2 : 1);
      events.push(character(sequence, input[0] ?? esc, input && alt ? 2 : 0));
      this.buffer = this.buffer.slice(sequence.length);
      return;
    }
    // A trailing high surrogate may extend the preceding grapheme.
    const last = input.charCodeAt(input.length - 1);
    const safe = !flush && last >= 0xd800 && last <= 0xdbff ? input.slice(0, -1) : input;
    let consumed = 0;
    for (const { segment, index } of segments.segment(safe)) {
      if (segment.charCodeAt(0) < 32 || segment === "\x7f") break;
      if (!flush && index + segment.length === safe.length) break;
      const prefixed = alt && index === 0;
      events.push(character(prefixed ? esc + segment : segment, segment, prefixed ? 2 : 0));
      consumed = index + segment.length;
    }
    if (consumed) this.buffer = input.slice(consumed);
  }
}

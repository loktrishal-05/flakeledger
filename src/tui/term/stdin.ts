import { InputDecoder, type InputEvent } from "./keys.ts";

type Input = Pick<NodeJS.ReadableStream, "on" | "off" | "setEncoding" | "resume"> & {
  isTTY?: boolean;
  isRaw?: boolean;
  setRawMode?(value: boolean): void;
};

export function attachInput(stdin: Input, onEvents: (events: InputEvent[]) => void,
  { escTimeoutMs = 30 } = {}): () => void {
  const decoder = new InputDecoder();
  const raw = !!stdin.isRaw;
  let timer: NodeJS.Timeout | undefined;
  function emit(events: InputEvent[]): void {
    if (events.length) onEvents(events);
  }
  function finish(): void {
    clearTimeout(timer);
    emit(decoder.flush());
  }
  function data(chunk: string): void {
    clearTimeout(timer);
    const events = decoder.feed(chunk);
    if (decoder.pending()) timer = setTimeout(finish, escTimeoutMs);
    emit(events);
  }
  if (stdin.isTTY) stdin.setRawMode?.(true);
  stdin.setEncoding("utf8");
  stdin.on("data", data);
  stdin.on("end", finish);
  // The trust prompt's readline.close() pauses stdin, and a data listener does not undo that.
  stdin.resume();
  return () => {
    clearTimeout(timer);
    stdin.off("data", data);
    stdin.off("end", finish);
    if (stdin.isTTY) stdin.setRawMode?.(raw);
  };
}

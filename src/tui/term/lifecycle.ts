import { scrub } from '../../ledger.ts';
import type { EventEmitter } from "node:events";
import type { Renderer } from "./renderer.ts";

type Host = Pick<EventEmitter, "on" | "off"> & {
  stdin: { isTTY?: boolean; isRaw?: boolean; setRawMode?: (raw: boolean) => void };
  stderr: { write: (text: string) => unknown };
  exit: (code: number) => void;
};

export function installRestore(renderer: Pick<Renderer, "stop">, { process, onSignal }: {
  process: Host; onSignal?: (code: number) => void;
}) {
  const { stdin } = process;
  const wasRaw = !!stdin.isRaw;
  const changeRaw = stdin.isTTY && !wasRaw;
  let restored = false;

  function restore() {
    if (restored) return;
    restored = true;
    try {
      renderer.stop();
    } finally {
      if (changeRaw) stdin.setRawMode?.(wasRaw);
    }
  }

  function terminate(code: number) {
    restore();
    if (onSignal) onSignal(code);
    else process.exit(code);
  }

  function crash(error: unknown) {
    restore();
    const message = error instanceof Error ? error.stack ?? error.message : String(error);
    process.stderr.write(scrub(message) + "\n");
    process.exit(1);
  }

  const handlers = {
    exit: restore,
    SIGINT: () => terminate(130),
    SIGTERM: () => terminate(143),
    uncaughtException: crash,
    unhandledRejection: crash,
  };
  for (const [event, handler] of Object.entries(handlers)) process.on(event, handler);
  if (changeRaw) stdin.setRawMode?.(true);
  return () => {
    for (const [event, handler] of Object.entries(handlers)) process.off(event, handler);
    restore();
  };
}

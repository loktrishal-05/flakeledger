import { addAbortListener } from 'node:events';
import type { AgentEvent } from './events.ts';

type Listener = (event: AgentEvent) => void;
const capacity = 10_000;

export class EventBus {
  #listeners = new Set<Listener>();
  #streams = new Map<Listener, () => void>();
  #closed = false;
  #listenerErrors = 0;
  #droppedEvents = 0;

  get listenerErrors(): number { return this.#listenerErrors; }

  // Count buffer evictions across all stream subscriptions.
  get droppedEvents(): number { return this.#droppedEvents; }

  emit(event: AgentEvent): void {
    if (this.#closed) return;
    for (const enqueue of this.#streams.keys()) enqueue(event);
    for (const listener of [...this.#listeners]) {
      try {
        listener(event);
      } catch {
        this.#listenerErrors++;
      }
    }
  }

  on(listener: Listener): () => void {
    const subscription: Listener = event => listener(event);
    if (!this.#closed) this.#listeners.add(subscription);
    return () => { this.#listeners.delete(subscription); };
  }

  // Subscription starts on first read. Close drains queued events, while abort cancels the read.
  async *stream(signal?: AbortSignal): AsyncGenerator<AgentEvent> {
    if (this.#closed || signal?.aborted) return;
    const buffer: (AgentEvent | undefined)[] = [];
    let head = 0;
    let size = 0;
    let wake: (() => void) | undefined;
    const enqueue: Listener = event => {
      buffer[(head + size) % capacity] = event;
      if (size === capacity) {
        head = (head + 1) % capacity;
        this.#droppedEvents++;
      } else {
        size++;
      }
      wake?.();
    };
    const stop = () => {
      this.#streams.delete(enqueue);
      wake?.();
    };
    this.#streams.set(enqueue, stop);
    const abort = signal && addAbortListener(signal, () => {
      buffer.length = 0;
      size = 0;
      stop();
    });
    try {
      while (!signal?.aborted) {
        if (size === 0) {
          if (this.#closed) return;
          await new Promise<void>(resolve => { wake = resolve; });
          wake = undefined;
          continue;
        }
        const event = buffer[head]!;
        buffer[head] = undefined;
        head = (head + 1) % capacity;
        size--;
        yield event;
      }
    } finally {
      stop();
      abort?.[Symbol.dispose]();
    }
  }

  close(): void {
    this.#closed = true;
    this.#listeners.clear();
    for (const stop of this.#streams.values()) stop();
  }
}

import { createInterface } from 'node:readline';
import { stripVTControlCharacters } from 'node:util';
import type { Readable, Writable } from 'node:stream';
import type { AgentEvent, VerificationStatus } from '../agent/events.ts';
import type { ApprovalRequest } from '../agent/session.ts';
import type { Question } from '../agent/tools/types.ts';
import { isRecord } from '../config/schema.ts';
import { diagnostic, scrub } from '../ledger.ts';
import { SessionView, type SessionOptions } from './app/session-view.ts';

export type PlainStreams = { input: Readable; output: Writable };

export function plainText(text: string) {
  return stripVTControlCharacters(text).replaceAll(/[^\x20-\x7e\n\t]/gu, '?');
}

export class PlainView extends SessionView {
  readonly #streams: PlainStreams;
  readonly #hooks: SessionOptions;
  #lines: string[] = [];
  #waiting?: (line: string | undefined) => void;
  #closed = false;
  #busy = false;
  #interrupted = false;
  #code = 0;
  #reader?: ReturnType<typeof createInterface>;
  #calls = new Map<string, string>();
  #streaming = new Set<string>();
  #lastVerification?: VerificationStatus;
  #questions = Promise.resolve();

  constructor(hooks: SessionOptions, streams: PlainStreams) {
    super(hooks);
    this.#hooks = hooks;
    this.#streams = streams;
  }

  print(text: string) { this.#streams.output.write(plainText(scrub(text))); }

  #read(prompt: string) {
    this.print(prompt);
    if (this.#interrupted && this.#busy) return Promise.resolve(undefined);
    if (this.#lines.length) return Promise.resolve(this.#lines.shift());
    if (this.#closed) return Promise.resolve(undefined);
    return new Promise<string | undefined>(resolve => { this.#waiting = resolve; });
  }

  #deliver(line?: string) {
    const waiting = this.#waiting;
    this.#waiting = undefined;
    if (waiting) waiting(line);
    else if (line !== undefined) this.#lines.push(line);
  }

  stop(code = 0) {
    this.#code = code;
    this.#closed = true;
    this.#lines = [];
    this.#hooks.interrupt?.();
    this.#deliver();
    this.#reader?.close();
  }

  #signal = () => {
    if (!this.#busy || this.#interrupted) return this.stop();
    this.#interrupted = true;
    this.#hooks.interrupt?.();
    this.#deliver();
    this.print('\nInterrupted.\n');
  };

  async start() {
    this.#reader = createInterface({ input: this.#streams.input, terminal: false, crlfDelay: Infinity });
    this.#reader.on('line', line => {
      if (line === '\x03') this.#signal();
      else if (line === '\x04') this.stop();
      else this.#deliver(line);
    });
    this.#reader.on('close', () => {
      this.#closed = true;
      this.#deliver();
      if ((this.#streams.input as Readable & { isTTY?: boolean }).isTTY && this.#busy) this.#hooks.interrupt?.();
    });
    process.on('SIGINT', this.#signal);
    try {
      await this.#loop();
      return this.#code;
    } finally {
      process.off('SIGINT', this.#signal);
      this.#reader.close();
    }
  }

  async #loop() {
    let line = await this.#read('> ');
    while (line !== undefined) {
      let prompt = line;
      while (prompt.endsWith('\\')) {
        const next = await this.#read('... ');
        if (next === undefined) return;
        prompt = prompt.slice(0, -1) + '\n' + next;
      }
      if (prompt.trim() === '/exit') return;
      this.#busy = true;
      this.#interrupted = false;
      try {
        if (prompt.trim()) await this.#submit(prompt.trim());
      } catch (error) {
        this.print(diagnostic(error) + '\n');
      } finally {
        this.#busy = false;
      }
      line = await this.#read('> ');
    }
  }

  async #submit(prompt: string) {
    if (prompt === '/help') {
      this.print('/help /mode plan|build|auto /model <ref> /new /sessions /compact /review-turn /verify /undo /redo /exit\n');
    } else if (prompt.startsWith('/') && !prompt.startsWith('/verify ')) {
      await this.command(prompt);
    } else {
      await this.#hooks.runTurn(prompt, []);
    }
  }

  #question(prompt: string) {
    const answer = this.#questions.then(() => this.#read(prompt));
    this.#questions = answer.then(() => { this.print('\n'); });
    return answer;
  }

  override async approve(req: ApprovalRequest) {
    const answer = await this.#question(`Allow ${req.tool} ${JSON.stringify(req.target)} ${req.reason} ${req.tool === "bash" ? req.title : ""}? [y]es once / [a]lways this session / [n]o: `);
    if (answer === 'y') return 'allow-once' as const;
    if (answer === 'a') return 'allow-session' as const;
    return 'deny' as const;
  }

  override async ask(q: Question) {
    return this.#question(q.question + (q.options?.length ? ' (' + q.options.join(', ') + ')' : '') + ': ');
  }

  override apply(e: AgentEvent) {
    switch (e.type) {
      case 'text.delta':
        this.#streaming.add(e.messageId);
        this.print(e.text);
        break;
      case 'message.end':
        if (!this.#streaming.has(e.messageId)) this.print(e.text);
        this.#streaming.clear();
        this.#lastVerification = undefined;
        this.print('\n');
        break;
      case 'tool.call': {
        const input = isRecord(e.input) ? e.input : {};
        const target = String(input.path ?? input.command ?? input.url ?? '');
        this.#calls.set(e.callId, [e.tool, target].filter(Boolean).join(' '));
        break;
      }
      case 'tool.result': {
        const label = this.#calls.get(e.callId) ?? 'unknown';
        this.#calls.delete(e.callId);
        this.print(`\n[tool] ${label.replaceAll(/[\r\n]/g, ' ')} ... ${e.ok ? 'ok' : 'failed'} (${Math.round(e.durationMs)}ms)\n`);
        if (e.ok && (label.startsWith('edit ') || label.startsWith('write ') || label.startsWith('apply_patch'))) this.print(e.output + '\n');
        break;
      }
      case 'review.verdict': this.print(`\nReview (${e.verdict}): ${e.message}\n`); break;
      case 'scope.warning':
      case 'error': this.print('\n' + e.message + '\n'); break;
      case 'verify.status':
        this.print(`\nVerification: ${e.status}\n`);
        this.#lastVerification = e.status;
        break;
      case 'turn.end':
        if (e.reason !== 'done') this.print('\n' + e.reason + '\n');
        if (e.verification && this.#lastVerification !== e.verification) this.print(`Verification: ${e.verification}\n`);
        this.#lastVerification = undefined;
        this.#calls.clear();
        this.#streaming.clear();
        break;
    }
  }
}

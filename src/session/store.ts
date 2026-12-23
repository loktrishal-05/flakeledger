import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, posix, resolve, win32 } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import { encodeEvent, isAgentEvent, type AgentEvent, type EventPayload } from '../agent/events.ts';
import { isRecord } from '../config/schema.ts';
import { redactedJson, appendLine, InvalidLedgerJson, loadLines, recoverLedger, verifyChain, type LedgerRecord } from '../ledger.ts';
import { acquireLock, RunLockedError } from '../run-lock.ts';
import { safePath } from '../safe-path.ts';
import { metadata, type SessionMeta, type SessionStart } from './metadata.ts';

export { historyFromEvents, titleFromPrompt } from './history.ts';
export type { SessionMeta } from './metadata.ts';

const idPattern = /^ses_[a-z0-9]{16}$/;
const format = 'flakeledger-session/1';
type Integrity = { ok: boolean; firstBadSeq?: number; recovered: boolean };
type StoredEvent = AgentEvent & LedgerRecord;
type Loaded = { meta: SessionMeta | null; events: StoredEvent[]; integrity: Integrity };
type Start = EventPayload<'session.start'> & { at?: string };

function resolveProject(cwd: string) {
  if (cwd.startsWith('/')) return posix.resolve(cwd);
  if (/^[a-z]:[\\/]/i.test(cwd)) return win32.resolve(cwd);
  return resolve(cwd);
}

function project(cwd: string) {
  const path = resolveProject(cwd);
  return { cwd: path, cwdHash: createHash('sha256').update(path).digest('hex') };
}

export function matchesProject(meta: SessionMeta, cwd: string) {
  const target = project(cwd);
  // Older ledgers can only prove an exact, unmasked path match.
  return meta.cwdHash === undefined ? meta.cwd === target.cwd : meta.cwdHash === target.cwdHash;
}

function withoutChain(event: AgentEvent & Partial<LedgerRecord>): AgentEvent {
  const clean = { ...event };
  delete clean.seq;
  delete clean.prevHash;
  delete clean.hash;
  return clean;
}

function belongs(event: unknown, id: string, index: number): event is AgentEvent {
  return isAgentEvent(event) && event.sessionId === id
    && (index === 0 ? event.type === 'session.start' && event.turn === 0 : event.type !== 'session.start');
}

function readEvents(path: string, id: string) {
  let records: LedgerRecord[];
  let droppedTail = false;
  let firstBadSeq: number | undefined;
  try {
    ({ records, droppedTail } = loadLines(path));
    firstBadSeq = verifyChain(records).firstBadSeq;
  } catch (error) {
    if (!(error instanceof InvalidLedgerJson)) throw error;
    ({ records, firstBadSeq } = error);
  }
  const prefix = firstBadSeq === undefined ? records : records.slice(0, firstBadSeq - 1);
  const invalid = prefix.findIndex((event, index) => !belongs(event, id, index));
  if (invalid >= 0) firstBadSeq = invalid + 1;
  if (!records.length) firstBadSeq = 1;
  const recovered = firstBadSeq === undefined && droppedTail && recoverLedger(path).droppedTail;
  const events = (invalid < 0 ? prefix : prefix.slice(0, invalid)) as StoredEvent[];
  const integrity: Integrity = firstBadSeq === undefined ? { ok: true, recovered } : { ok: false, firstBadSeq, recovered };
  return { events, integrity };
}

function writeMeta(dir: string, meta: SessionMeta, secrets: readonly string[]) {
  const path = safePath(dir, 'meta.json');
  const json = redactedJson(meta, undefined, secrets);
  try {
    if (isDeepStrictEqual(JSON.parse(readFileSync(path, 'utf8')), JSON.parse(json))) return;
  } catch (error) {
    if (!(error instanceof SyntaxError) && (error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  const temp = join(dir, `.meta-${randomUUID()}.tmp`);
  writeFileSync(temp, `${json}\n`, { flag: 'wx' });
  try {
    renameSync(temp, path);
  } catch (error) {
    unlinkSync(temp);
    throw error;
  }
}

function redactedEvent(event: AgentEvent, extraSecrets: readonly string[] = []): AgentEvent {
  return JSON.parse(encodeEvent(withoutChain(event), [...extraSecrets]));
}

export class SessionStore {
  readonly #root: string;
  readonly #extraSecrets: readonly string[];

  constructor(dataDir: string, secrets: readonly string[] = []) {
    this.#root = resolve(dataDir);
    this.#extraSecrets = secrets.filter(Boolean);
  }

  #record(path: string, event: AgentEvent) {
    return appendLine(path, redactedEvent(event, this.#extraSecrets), undefined, this.#extraSecrets) as StoredEvent;
  }

  get dataDir() { return this.#root; }
  get dataDirectory() { return this.dataDir; }

  #directory(id: string) {
    if (!idPattern.test(id)) throw new RangeError('Invalid session ID');
    return safePath(this.#root, `sessions/${id}`);
  }

  async #locked<T>(id: string, action: (dir: string) => T): Promise<T> {
    this.#directory(id);
    // Keep the lock outside the session so deletion and waiting writers use the same lock.
    const path = safePath(this.#root, `.session-locks/${id}`);
    const deadline = performance.now() + 16_000;
    while (true) {
      let lock;
      try {
        lock = await acquireLock(path, { resume: false, recoverExpired: false });
      } catch (error) {
        if (!(error instanceof RunLockedError) || performance.now() >= deadline) throw error;
        await sleep(25);
        continue;
      }
      try {
        const dir = this.#directory(id);
        if (!statSync(dir, { throwIfNoEntry: false })?.isDirectory()) {
          throw Object.assign(new Error('Session not found'), { code: 'ENOENT' });
        }
        return action(dir);
      } finally {
        lock.release();
      }
    }
  }

  #publish(start: SessionStart, events: readonly AgentEvent[] = []) {
    const id = `ses_${Date.now().toString(36).padStart(10, '0')}${randomBytes(3).toString('hex')}`;
    const destination = this.#directory(id);
    const root = safePath(this.#root, 'sessions');
    mkdirSync(root, { recursive: true });
    const dir = mkdtempSync(join(root, '.new-'));
    const path = join(dir, 'events.jsonl');
    const first = this.#record(path, { ...start, sessionId: id }) as SessionStart;
    const stored = events.map(event => this.#record(path, { ...event, sessionId: id }));
    writeMeta(dir, metadata(first, stored), this.#extraSecrets);
    renameSync(dir, destination);
    return { id, append: (event: AgentEvent) => this.append(id, event) };
  }

  async create(start: Start | Extract<AgentEvent, { type: 'session.start' }>) {
    const event: SessionStart = {
      ...start, ...project(start.cwd), at: start.at ?? new Date().toISOString(),
      v: 1, type: 'session.start', sessionId: '', turn: 0,
    };
    if (!isAgentEvent(event)) throw new RangeError('Invalid session start');
    return this.#publish(event);
  }

  #read(dir: string, id: string): Loaded {
    const { events, integrity } = readEvents(safePath(dir, 'events.jsonl'), id);
    const first = events[0] as SessionStart | undefined;
    return { events, integrity, meta: first ? metadata(first, events.slice(1)) : null };
  }

  async append(id: string, event: AgentEvent) {
    if (!belongs(event, id, 1)) throw new RangeError('Invalid session event');
    await this.#locked(id, dir => {
      const { events, integrity } = this.#read(dir, id);
      requireIntact(integrity);
      if (event.type === 'turn.start' && !event.subagent && events.some(old => old.type === 'turn.start' && !old.subagent && old.turn === event.turn)) {
        throw new Error('Another console already continued this session. Reopen it to load the new turn.');
      }
      events.push(this.#record(safePath(dir, 'events.jsonl'), event));
      writeMeta(dir, metadata(events[0] as SessionStart, events.slice(1)), this.#extraSecrets);
    });
  }

  async load(id: string): Promise<Loaded> {
    return this.#locked(id, dir => {
      const loaded = this.#read(dir, id);
      if (loaded.integrity.ok && loaded.meta) writeMeta(dir, loaded.meta, this.#extraSecrets);
      return loaded;
    });
  }

  async list({ cwd, limit = 50 }: { cwd?: string; limit?: number } = {}) {
    if (!Number.isSafeInteger(limit) || limit < 0) throw new RangeError('Invalid session list limit');
    const root = safePath(this.#root, 'sessions');
    if (!statSync(root, { throwIfNoEntry: false })) return [];
    const entries = readdirSync(root, { withFileTypes: true });
    const sessions: SessionMeta[] = [];
    for (const entry of entries) {
      if (!entry.isDirectory() || !idPattern.test(entry.name)) continue;
      try {
        const { meta } = await this.load(entry.name);
        if (meta && (cwd === undefined || matchesProject(meta, cwd))) sessions.push(meta);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
    }
    return sessions.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt) || b.id.localeCompare(a.id)).slice(0, limit);
  }

  async latest(cwd: string) {
    return (await this.list({ cwd, limit: 1 }))[0];
  }

  async verify(id: string) {
    const { events, integrity, meta } = await this.load(id);
    return { ...integrity, events: events.length, turns: meta?.turns ?? 0 };
  }

  async fork(id: string, atTurn: number) {
    const { events, integrity, meta } = await this.load(id);
    requireIntact(integrity);
    if (!Number.isSafeInteger(atTurn) || atTurn < 0 || atTurn > meta!.turns) throw new RangeError('Invalid fork turn');
    let turns = 0;
    const end = atTurn === 0 ? 0 : events.findIndex(event => event.type === 'turn.end' && ++turns === atTurn);
    const start = events[0] as SessionStart;
    return this.#publish({
      ...start, at: new Date().toISOString(), parentId: id, forkedAtTurn: atTurn, importedFrom: undefined,
    }, events.slice(1, end + 1));
  }

  async export(id: string) {
    const { events, integrity } = await this.load(id);
    requireIntact(integrity);
    const [start, ...rest] = events;
    const first = redactedEvent({ ...(start as SessionStart), cwd: '.', cwdHash: undefined }, this.#extraSecrets) as SessionStart;
    const portable = rest.map(event => redactedEvent(event, this.#extraSecrets));
    return { format, meta: metadata(first, portable), events: [first, ...portable] };
  }

  async import(bundle: unknown) {
    if (!isRecord(bundle) || bundle.format !== format || !isRecord(bundle.meta) || !Array.isArray(bundle.events)) {
      throw new RangeError('Invalid session bundle');
    }
    const { id, cwd } = bundle.meta;
    if (typeof id !== 'string' || !idPattern.test(id) || typeof cwd !== 'string'
      || !bundle.events.length || !Array.from(bundle.events).every((event, index) => belongs(event, id, index))) {
      throw new RangeError('Invalid session bundle events');
    }
    const [start, ...events] = bundle.events as [SessionStart, ...AgentEvent[]];
    if (cwd !== '.' || start.cwd !== cwd) throw new RangeError('Invalid session bundle cwd');
    const supplied = bundle.meta;
    if (!Object.entries(metadata(start, events)).every(([key, value]) => supplied[key] === value)) {
      throw new RangeError('Invalid session bundle metadata');
    }
    return this.#publish({ ...start, ...project(process.cwd()), importedFrom: id }, events);
  }

  async delete(id: string) {
    return this.#locked(id, dir => {
      const trash = safePath(this.#root, 'trash');
      mkdirSync(trash, { recursive: true });
      const destination = join(trash, `${id}-${randomUUID()}`);
      renameSync(dir, destination);
      return destination;
    });
  }
}

function requireIntact(integrity: Integrity) {
  if (!integrity.ok) throw new Error(`Invalid session ledger at seq ${integrity.firstBadSeq}`);
}

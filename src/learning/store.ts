import { randomBytes } from 'node:crypto';
import { existsSync, realpathSync, lstatSync } from 'node:fs';
import { acquireLock } from '../run-lock.ts';
import { dirname, resolve } from 'node:path';
import {
  appendLine, loadLines, verifyChain, type LedgerRecord,
} from '../ledger.ts';
import { safePath } from '../safe-path.ts';
import {
  MAX_RECORDS, idPattern, advisoryBlock, buildFailureRecord,
  parseFailureRecord, workspaceHash, type FailureInput, type FailureRecord,
} from './failures.ts';

export type StoredFailureRecord = FailureRecord & { seq: number; disabled: boolean };
export type TombstoneRecord = {
  v: 1; kind: 'tombstone'; id: string; timestamp: string; targetId: string;
};
type ListOptions = { workspaceHash?: string; includeDisabled?: boolean; limit?: number };
const classRank: Record<FailureRecord['failureClass'], number> = {
  verification: 3, 'stale-edit': 2, 'policy-denial': 1,
};
const tombIdPattern = /^(?:lrn|tmb)_[a-z0-9]{8,64}$/;

function parseTombstone(raw: unknown): TombstoneRecord | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const value = raw as Record<string, unknown>;
  if (value.v !== 1 || value.kind !== 'tombstone') return undefined;
  if (typeof value.id !== 'string' || !tombIdPattern.test(value.id)) return undefined;
  if (typeof value.timestamp !== 'string' || !Number.isFinite(Date.parse(value.timestamp))) return undefined;
  if (typeof value.targetId !== 'string') return undefined;
  if (value.targetId !== '*' && !idPattern.test(value.targetId)) return undefined;
  return { v: 1, kind: 'tombstone', id: value.id, timestamp: value.timestamp, targetId: value.targetId };
}

function newTombstoneId() {
  return `tmb_${randomBytes(8).toString('hex')}`;
}

export class LearningStore {
  readonly #root: string;
  readonly #cwd: string;

  constructor(dataDir: string, cwd = process.cwd()) {
    this.#root = resolve(dataDir);
    this.#cwd = resolve(cwd);
  }

  get #file() {
    const file = safePath(this.#root, 'learning/failures.jsonl');
    // Resolve existing parents even before the data directory has been created.
    let parent = dirname(file);
    while (!lstatSync(parent, { throwIfNoEntry: false })) {
      if (dirname(parent) === parent) throw new Error('Missing data directory root');
      parent = dirname(parent);
    }
    const workspace = realpathSync(this.#cwd);
    for (let dir = realpathSync(parent); ; dir = dirname(dir)) {
      if (dir === workspace || existsSync(resolve(dir, '.git'))) throw new Error('Learning requires storage outside the workspace');
      if (dir === dirname(dir)) break;
    }
    if ((lstatSync(file, { throwIfNoEntry: false })?.nlink ?? 1) > 1) throw new Error('Linked learning ledger');
    return file;
  }

  async #append(fields: object) {
    const lock = await acquireLock(dirname(this.#file), { resume: false });
    try {
      this.#read();
      return appendLine(this.#file, fields);
    } finally {
      lock.release();
    }
  }

  #read(): LedgerRecord[] {
    let records: LedgerRecord[];
    try {
      ({ records } = loadLines(this.#file));
    } catch (error) {
      if (error instanceof SyntaxError) throw new Error('Invalid learning ledger JSON');
      throw error;
    }
    const checked = verifyChain(records);
    if (!checked.ok) throw new Error(`Invalid learning ledger at line ${checked.firstBadSeq}: ${checked.reason}`);
    return records;
  }

  #scan() {
    const failures: StoredFailureRecord[] = [];
    const disabledIds = new Set<string>();
    let clearedSeq = 0;
    for (const raw of this.#read()) {
      if (raw.kind === 'failure') {
        const parsed = parseFailureRecord(raw);
        if (parsed) failures.push({ ...parsed, seq: raw.seq, disabled: false });
        continue;
      }
      const tombstone = parseTombstone(raw);
      if (!tombstone) continue;
      if (tombstone.targetId === '*') clearedSeq = raw.seq;
      else disabledIds.add(tombstone.targetId);
    }
    for (const failure of failures) {
      failure.disabled = disabledIds.has(failure.id) || failure.seq < clearedSeq;
    }
    return { failures, active: failures.filter(failure => !failure.disabled) };
  }

  async record(input: FailureInput, secrets: readonly string[] = []): Promise<StoredFailureRecord> {
    const built = buildFailureRecord(input, secrets);
    const entry = await this.#append({ v: 1, kind: 'failure', ...built });
    const parsed = parseFailureRecord(entry) ?? built;
    return { ...parsed, seq: entry.seq, disabled: false };
  }

  list({ workspaceHash: hash, includeDisabled = false, limit }: ListOptions = {}): StoredFailureRecord[] {
    const { failures, active } = this.#scan();
    let selected = includeDisabled ? failures : active;
    if (hash !== undefined) selected = selected.filter(record => record.workspaceHash === hash);
    if (limit !== undefined) {
      if (!Number.isSafeInteger(limit) || limit < 0) throw new RangeError('Invalid learning list limit');
      selected = selected.slice(0, limit);
    }
    return selected;
  }

  relevant(hash: string, limit = MAX_RECORDS): StoredFailureRecord[] {
    if (!Number.isSafeInteger(limit) || limit < 0) throw new RangeError('Invalid learning limit');
    const capped = Math.min(limit, MAX_RECORDS);
    return this.#scan().active
      .filter(record => record.workspaceHash === hash)
      .sort((a, b) => classRank[b.failureClass] - classRank[a.failureClass]
        || Date.parse(b.timestamp) - Date.parse(a.timestamp) || b.seq - a.seq)
      .slice(0, capped);
  }

  show(id: string): StoredFailureRecord | undefined {
    if (!idPattern.test(id)) return undefined;
    return this.#scan().failures.find(record => record.id === id);
  }

  async disable(id: string) {
    if (!idPattern.test(id)) throw new RangeError('Invalid learning record id');
    if (!this.show(id)) throw new RangeError('Unknown learning record');
    return this.#tombstone(id);
  }

  clear() { return this.#tombstone('*'); }

  async #tombstone(targetId: string) {
    const tombstone: TombstoneRecord = {
      v: 1, kind: 'tombstone', id: newTombstoneId(), timestamp: new Date().toISOString(), targetId,
    };
    await this.#append(tombstone);
    return tombstone;
  }

  integrity() {
    const { failures, active } = this.#scan();
    return { ok: true, records: failures.length, active: active.length };
  }
}

export async function recordFailures(
  store: LearningStore | undefined,
  failures: readonly FailureInput[],
  enabled: boolean,
  secrets: readonly string[] = [],
): Promise<number> {
  if (!store || !enabled) return 0;
  let recorded = 0;
  for (const failure of failures) {
    try {
      await store.record(failure, secrets);
      recorded++;
    } catch {
      // Advisory memory never blocks primary work or breaks a session end.
    }
  }
  return recorded;
}

export function advisoryFor(
  store: LearningStore,
  cwd: string,
  enabled: boolean,
  secrets: readonly string[] = [],
): string {
  if (!enabled) return '';
  try {
    return advisoryBlock(store.relevant(workspaceHash(cwd), MAX_RECORDS), secrets);
  } catch {
    return '';
  }
}

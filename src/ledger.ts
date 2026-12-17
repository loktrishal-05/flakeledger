import { createHash } from 'node:crypto';
import {
  closeSync, fsyncSync, mkdirSync, openSync, readFileSync, readSync, statSync, truncateSync, writeSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, resolve } from 'node:path';
import { safePath } from './safe-path.ts';

const genesis = '0'.repeat(64);
export type LedgerRecord = Record<string, unknown> & { seq: number; prevHash: string; hash: string };
type Tail = { seq: number; hash: string; bytes: number };
const tails = new Map<string, Tail & { lastLine: Buffer }>();

function sha256(text: string) {
  return createHash('sha256').update(text).digest('hex');
}

export function runKey(commit: string, testId: string, seed: number | string, order: number | null) {
  return sha256(JSON.stringify([commit, testId, seed, order]));
}

export function effectKey(taskId: string, kind: string, candidateSha: string) {
  return sha256(JSON.stringify([taskId, kind, candidateSha]));
}

const home = new RegExp(
  homedir().split(/[\\/]/).map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[/\\\\]+'),
  process.platform === 'win32' ? 'gi' : 'g',
);
const token = /\bsk-[A-Za-z0-9_-]{16,}|(?:ghp_|github_pat_|AKIA|squ_|sqp_)[A-Za-z0-9_-]+/g;

export function scrub(text: string, secrets: string[] = environmentSecrets()) {
  const values = secrets.filter(Boolean).sort((a, b) => b.length - a.length);
  for (const value of values) text = text.replaceAll(value, '[REDACTED]');
  return text.replace(home, '~').replace(token, '[REDACTED]');
}

// Historical hashes use UTF-16 code-unit order, independent of locale.
function compareKeys(a: string, b: string) {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

export function canonicalJson(record: object) {
  return JSON.stringify(record, (_, value) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
    return Object.fromEntries(Object.keys(value).sort(compareKeys).map(key => [key, value[key]]));
  });
}

export function verifyChain(records: readonly unknown[]): {
  ok: boolean; firstBadSeq?: number; reason?: string;
} {
  let previous = genesis;
  for (const [index, record] of records.entries()) {
    const firstBadSeq = index + 1;
    const bad = (reason: string) => ({ ok: false, firstBadSeq, reason });
    if (!record || typeof record !== 'object') return bad('Invalid record');
    const { hash, ...line } = record as LedgerRecord;
    if (line.seq !== firstBadSeq) return bad('Unexpected sequence number');
    if (line.prevHash !== previous) return bad('Broken prevHash');
    if (hash !== sha256(previous + canonicalJson(line))) return bad('Hash mismatch');
    previous = hash;
  }
  return { ok: true };
}

export class InvalidLedgerJson extends SyntaxError {
  firstBadSeq: number;
  records: LedgerRecord[];

  constructor(prefix: LedgerRecord[]) {
    super(`Invalid ledger JSON at line ${prefix.length + 1}`);
    this.firstBadSeq = verifyChain(prefix).firstBadSeq ?? prefix.length + 1;
    this.records = prefix;
  }
}

function scan(path: string) {
  let data: Buffer;
  try {
    data = readFileSync(safePath(dirname(path), basename(path)));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    data = Buffer.alloc(0);
  }
  const records: LedgerRecord[] = [];
  // Track byte offsets, not JS string lengths: a crash can split a UTF-8 character.
  let bytes = 0;
  while (bytes < data.length) {
    const end = data.indexOf(10, bytes);
    if (end === -1) break;
    try {
      records.push(JSON.parse(data.toString('utf8', bytes, end)));
    } catch {
      throw new InvalidLedgerJson(records);
    }
    bytes = end + 1;
  }
  return { records, bytes, droppedTail: bytes !== data.length };
}

export function loadLines(path: string) {
  const file = resolve(path);
  tails.delete(file);
  const { records, droppedTail } = scan(file);
  return { records, droppedTail };
}

// Writer only: remove a torn suffix even if there is no new work to append.
export function recoverLedger(file: string) {
  tails.delete(resolve(file));
  const { records, bytes, droppedTail } = scan(file);
  const result = verifyChain(records);
  if (!result.ok) throw new Error(`Invalid ledger at line ${result.firstBadSeq}: ${result.reason}`);
  if (droppedTail) truncateSync(safePath(dirname(file), basename(file)), bytes);
  mkdirSync(dirname(file), { recursive: true });
  return { records, droppedTail, seq: records.length, hash: records.at(-1)?.hash ?? genesis, bytes };
}

// One writer per ledger. Compare the exact bytes we hashed, even on coarse timestamp filesystems.
function checkedTail(file: string): Tail {
  const tail = tails.get(file);
  if (!tail || statSync(file, { throwIfNoEntry: false })?.size !== tail.bytes) return recoverLedger(file);
  const actual = Buffer.alloc(tail.lastLine.length);
  const fd = openSync(safePath(dirname(file), basename(file)), 'r');
  try {
    const count = readSync(fd, actual, 0, actual.length, tail.bytes - actual.length);
    if (count !== actual.length || !actual.equals(tail.lastLine)) {
      throw new Error(`Invalid ledger at line ${tail.seq}: cached tail mismatch`);
    }
  } finally {
    closeSync(fd);
  }
  return tail;
}

export function environmentSecrets(env = process.env) {
  return Object.entries(env)
    .filter(([name]) => /_(TOKEN|KEY|SECRET)$/i.test(name))
    .map(([, value]) => value ?? '');
}

export function diagnostic(error: unknown) {
  const text = error instanceof Error ? error.message : String(error);
  return scrub(text, environmentSecrets()).split(/[\r\n]/, 1)[0]!.slice(0, 300);
}

export function redactedJson(record: object, space?: number) {
  const secrets = environmentSecrets();
  return JSON.stringify(record, (_, value) =>
    typeof value === 'string' ? scrub(value, secrets) : value, space);
}

export function appendLine(path: string, record: object, afterSync?: () => void): LedgerRecord {
  const file = resolve(path);
  const fields = JSON.parse(redactedJson(record));
  delete fields.hash;

  const tail = checkedTail(file);
  const line = { ...fields, seq: tail.seq + 1, prevHash: tail.hash };
  const hash = sha256(tail.hash + canonicalJson(line));
  const entry = { ...line, hash };
  const data = Buffer.from(canonicalJson(entry) + '\n');
  const fd = openSync(safePath(dirname(file), basename(file)), 'a');
  try {
    let offset = 0;
    while (offset < data.length) {
      const written = writeSync(fd, data, offset, data.length - offset);
      if (!written) throw new Error('Ledger write made no progress');
      offset += written;
    }
    fsyncSync(fd);
    afterSync?.();
  } finally {
    closeSync(fd);
  }
  tails.set(file, { seq: entry.seq, hash, bytes: tail.bytes + data.length, lastLine: data });
  return entry;
}

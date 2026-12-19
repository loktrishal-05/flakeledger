import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, isAbsolute } from 'node:path';
import { appendLine, loadLines, verifyChain } from '../ledger.ts';
import { acquireLock } from '../run-lock.ts';
import { dataDir } from './paths.ts';

function hash(value: string | Buffer) {
  return createHash('sha256').update(value).digest('hex');
}

export function workspaceIdentity(cwd: string) {
  const directory = realpathSync.native(cwd);
  const folders = [directory];
  while (!existsSync(join(folders[0]!, '.git'))) {
    const parent = dirname(folders[0]!);
    if (parent === folders[0]) break;
    folders.unshift(parent);
  }
  const root = existsSync(join(folders[0]!, '.git')) ? folders[0]! : directory;
  const files = new Map<string, string>();
  const digests = new Map<string, string>();
  function read(file: string) {
    try {
      if (statSync(file).isFile()) {
        const bytes = readFileSync(file);
        files.set(file, bytes.toString('utf8'));
        digests.set(file, hash(bytes));
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
  function documents(dir: string) {
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const file = join(dir, entry.name);
      if (entry.isDirectory()) documents(file);
      else if (entry.isFile() && entry.name.endsWith('.md')) read(file);
    }
  }
  for (const folder of folders) {
    for (const name of ['.flakeledger/config.json', 'flakeledger.json', 'AGENTS.md', 'CLAUDE.md', '.flakeledger/instructions.md']) {
      read(join(folder, name));
    }
    documents(join(folder, '.flakeledger', 'agents'));
    documents(join(folder, '.flakeledger', 'commands'));
  }
  const canonical = process.platform === 'win32' ? root.toLowerCase() : root;
  const entries = [...digests].map(([file, digest]) => [relative(root, file), digest]);
  entries.sort((a, b) => a[0]!.localeCompare(b[0]!));
  return { root, workspace: hash(canonical), digest: hash(JSON.stringify(entries)), files };
}

type Identity = ReturnType<typeof workspaceIdentity>;

export function trustPath(identity: Identity, env = process.env, platform = process.platform, home?: string, file: 'approvals.jsonl' | 'mcp-approvals.jsonl' = 'approvals.jsonl') {
  const dir = dataDir(env, platform, home);
  if (!isAbsolute(dir)) throw new Error('Trust data directory must be absolute');
  const path = resolve(dir, 'workspace-trust', file);
  // Resolve existing ancestors, including junctions, before checking containment.
  let ancestor = dirname(path);
  while (!existsSync(ancestor)) ancestor = dirname(ancestor);
  const actual = resolve(realpathSync.native(ancestor), relative(ancestor, path));
  const rel = relative(identity.root, actual);
  if (!isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + (process.platform === 'win32' ? '\\' : '/'))) {
    throw new Error('Trust data directory must be outside the workspace');
  }
  return path;
}

export function trustRecords(path: string) {
  const { records, droppedTail } = loadLines(path);
  if (droppedTail || !verifyChain(records).ok || records.some(record =>
    typeof record.workspace !== 'string' || typeof record.digest !== 'string' ||
    !['add', 'remove'].includes(String(record.action)))) throw new Error('Invalid workspace trust store');
  return records;
}

export function isTrusted(identity: Identity, path: string) {
  try {
    const latest = trustRecords(path).findLast(record => record.workspace === identity.workspace);
    return latest?.action === 'add' && latest.digest === identity.digest;
  } catch {
    return false;
  }
}

export async function recordTrust(identity: Identity, path: string, action: 'add' | 'remove') {
  const lock = await acquireLock(dirname(path));
  try {
    trustRecords(path);
    appendLine(path, { workspace: identity.workspace, digest: identity.digest, action });
  } finally {
    lock.release();
  }
}

export async function trustCommand(cwd: string, args: string[]) {
  if (args.length !== 1) throw new RangeError('Usage: flakeledger trust list|add|remove|status');
  const identity = workspaceIdentity(cwd);
  const path = trustPath(identity);
  switch (args[0]) {
    case 'list': {
      const records = new Map(trustRecords(path).map(record => [record.workspace, record]));
      console.log(JSON.stringify([...records.values()].filter(record => record.action === 'add'), null, 2));
      break;
    }
    case 'add': case 'remove':
      await recordTrust(identity, path, args[0]);
      break;
    case 'status':
      console.log(isTrusted(identity, path) ? 'trusted' : 'inspection-only');
      break;
    default: throw new RangeError('Usage: flakeledger trust list|add|remove|status');
  }
  return 0;
}

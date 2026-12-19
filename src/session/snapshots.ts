import { mutation } from '../agent/tools/mutation.ts';
import { isSensitivePath } from '../agent/sensitive.ts';
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, realpathSync } from 'node:fs';
import { lstat, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { resolveExecutable } from '../exec-path.ts';
import { killTree } from '../kill-tree.ts';

type Options = { cwd: string; dataDir: string; sessionId: string };
type Git = (args: string[], input?: string) => Promise<string>;
const timeout = 20_000;
const identity = { NAME: 'flakeledger', EMAIL: 'snapshots@flakeledger.local' };

function environment(index: string) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.toUpperCase().startsWith('GIT_')));
  for (const role of ['AUTHOR', 'COMMITTER']) {
    for (const [key, value] of Object.entries(identity)) env['GIT_' + role + '_' + key] = value;
  }
  return { ...env, GIT_INDEX_FILE: index, GIT_LITERAL_PATHSPECS: '1', GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null' };
}

function runner(cwd: string, dir: string, index: string): Git {
  const executable = resolveExecutable('git');
  const env = environment(index);
  return (args, input = '') => new Promise((done, reject) => {
    const flags = ['--git-dir=' + dir];
    if (args[0] !== 'init') flags.push('--work-tree=' + cwd);
    const child = spawn(executable, [...flags, ...args], {
      cwd, env, windowsHide: true, detached: process.platform !== 'win32',
    });
    const failure = (reason: string) => reject(new Error('Snapshot git ' + args[0] + ' ' + reason));
    const timer = setTimeout(() => {
      killTree(child, 2000);
      failure('timed out');
    }, timeout);
    const chunks: Buffer[] = [];
    child.stdout.on('data', chunk => chunks.push(chunk));
    child.stderr.resume();
    // git may exit before reading stdin (EPIPE); a real failure still shows in the exit code.
    child.stdin.on('error', () => undefined);
    child.on('error', () => failure('could not start'));
    child.on('close', code => {
      clearTimeout(timer);
      if (code === 0) done(Buffer.concat(chunks).toString(args[0] === 'cat-file' ? 'latin1' : 'utf8'));
      else failure('failed with exit code ' + code);
    });
    child.stdin.end(input);
  });
}

function nulList(output: string) {
  return output.split('\0').filter(Boolean);
}

function checkedRef(ref: string) {
  if (typeof ref !== 'string' || !/^[a-f0-9]{40}$/.test(ref)) throw new Error('Invalid snapshot reference');
  return ref;
}

function parseChanges(status: string, stats: string) {
  const fields = nulList(status);
  const kinds = new Map<string, string>();
  for (let i = 0; i < fields.length; i += 2) kinds.set(fields[i + 1]!, fields[i]!);
  return nulList(stats).map(row => {
    const [added, removed, ...parts] = row.split('\t');
    const path = parts.join('\t');
    return { path, kind: kinds.get(path)!, additions: Number(added) || 0, deletions: Number(removed) || 0 };
  });
}

function diffArgs(from: string, to: string) {
  return ['diff', '--no-color', '--no-ext-diff', '--no-textconv', '--no-renames', checkedRef(from), checkedRef(to), '--'];
}

async function changes(git: Git, from: string, to: string) {
  const args = diffArgs(from, to);
  const run = (mode: string) => git(['diff', mode, '-z', ...args.slice(1)]);
  return parseChanges(await run('--name-status'), await run('--numstat'));
}

async function guarded<T>(action: () => Promise<T>) {
  try {
    return await action();
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('Snapshot git ')) throw error;
    throw new Error('Snapshot operation failed. Check project paths, references and storage permissions.');
  }
}

export class SnapshotStore {
  readonly timelinePath: string;
  readonly #cwd: string;
  readonly #dir: string;
  readonly #prefix: string;
  readonly #data: string;
  skipped: string[] = [];

  constructor({ cwd, dataDir, sessionId }: Options) {
    if (!/^[\w-]+$/.test(sessionId)) throw new Error('Invalid snapshot session ID');
    if (resolve(dataDir).split(sep).some(part => part.toLowerCase() === '.git')) {
      throw new Error('Invalid snapshot data directory');
    }
    try {
      this.#cwd = realpathSync(cwd);
      this.#data = existsSync(dataDir) ? realpathSync(dataDir) : resolve(dataDir);
    } catch {
      throw new Error('Invalid snapshot directory');
    }
    const hash = createHash('sha256').update(this.#cwd).digest('hex').slice(0, 16);
    this.#dir = join(this.#data, 'snapshots', hash);
    this.#prefix = 'refs/flakeledger/' + sessionId + '/';
    this.timelinePath = join(this.#data, 'sessions', sessionId, 'timeline.json');
  }

  async #init(git: Git) {
    const local = relative(this.#cwd, this.#data);
    const excludes = ['.git/', 'node_modules/'];
    if (!local || local.split(sep).some(part => part.toLowerCase() === '.git')) throw new Error('Invalid data directory');
    if (!isAbsolute(local) && local.split(sep)[0] !== '..') {
      if (/[\r\n]/.test(local)) throw new Error('Invalid exclusion');
      excludes.push('/' + local.split(sep).join('/').replaceAll(/[\\*?[\] ]/g, '\\$&') + '/');
    }
    if (!existsSync(join(this.#dir, 'HEAD'))) {
      await mkdir(this.#dir, { recursive: true });
      await git(['init', '--bare', '--object-format=sha1']);
      for (const key of ['autocrlf', 'safecrlf']) await git(['config', 'core.' + key, 'false']);
      if (process.platform === 'win32') await git(['config', 'core.longpaths', 'true']);
      await writeFile(join(this.#dir, 'info', 'attributes'), '* -text -filter -ident -working-tree-encoding\n');
    }
    await writeFile(join(this.#dir, 'info', 'exclude'), excludes.join('\n') + '\n');
  }

  #run<T>(action: (git: Git) => Promise<T>) {
    return guarded(async () => {
      const index = join(this.#dir, randomUUID() + '.index');
      const git = runner(this.#cwd, this.#dir, index);
      await this.#init(git);
      try {
        return await action(git);
      } finally {
        await rm(index, { force: true });
      }
    });
  }

  async #stage(git: Git) {
    // An empty private index lets Git apply nested ignore rules even to previously captured paths.
    const candidates = nulList(await git(['ls-files', '--others', '--exclude-standard', '-z']));
    const paths: string[] = [];
    this.skipped = [];
    for (const path of candidates) {
      const stat = await lstat(join(this.#cwd, path));
      if (!stat.isFile() || stat.nlink > 1 || isSensitivePath(path, this.#cwd, false) || stat.size > 5 * 1024 * 1024) this.skipped.push(path);
      else paths.push(path);
    }
    if (paths.length) await git(['add', '-A', '--pathspec-from-file=-', '--pathspec-file-nul'], paths.join('\0'));
    return { tree: (await git(['write-tree'])).trim(), files: paths.length };
  }

  async #capture(git: Git, label: string) {
    const { tree, files } = await this.#stage(git);
    const history = await git(['for-each-ref', '--sort=version:refname', '--format=%(objectname) %(tree)', this.#prefix]);
    const rows = history.trim().split('\n').filter(Boolean);
    const [parent, previous] = rows.at(-1)?.split(' ') ?? [];
    if (parent && previous === tree) return { ref: parent, files };
    const args = parent ? ['-p', parent] : [];
    const ref = (await git(['commit-tree', tree, ...args, '-F', '-'], label)).trim();
    await git(['update-ref', this.#prefix + (rows.length + 1), ref, '0'.repeat(40)]);
    return { ref, files };
  }

  capture(label: string) {
    return this.#run(git => this.#capture(git, label));
  }

  async #target(git: Git, to: string) {
    return to === 'WORKTREE' ? (await this.#stage(git)).tree : to;
  }

  diff(from: string, to = 'WORKTREE') {
    return this.#run(async git => {
      const target = await this.#target(git, to);
      const paths = (await changes(git, from, target)).map(row => row.path)
        .filter(path => !isSensitivePath(path, this.#cwd, false));
      return paths.length ? git([...diffArgs(from, target), ...paths]) : '';
    });
  }

  changedFiles(from: string, to = 'WORKTREE') {
    return this.#run(async git => changes(git, from, await this.#target(git, to)));
  }

  async restore(ref: string, { paths }: { paths?: string[] } = {}) {
    checkedRef(ref);
    for (const path of paths ?? []) {
      if (!path || isAbsolute(path) || /[\\:\0]/.test(path) ||
          path.split('/').some(part => !part || part === '..' || part.toLowerCase() === '.git')) {
        throw new Error('Invalid snapshot restore path');
      }
    }
    return this.#run(async git => {
      const before = await this.#capture(git, 'pre-restore');
      const files = await changes(git, before.ref, ref);
      const selected = files.filter(({ path }) => (!paths || paths.includes(path)) && !isSensitivePath(path, this.#cwd, false));
      const plans = selected.map(({ path, kind }) => {
        const target = mutation(this.#cwd, path);
        // Never overwrite a file missing from the safety snapshot.
        if (target.exists === (kind === 'A')) throw new Error('Protected file');
        return { target, path, kind };
      });
      for (const { target, path, kind } of plans) {
        if (kind === 'D') target.save();
        else {
          const entry = await git(['ls-tree', '-z', ref, '--', path]);
          const [mode, type, oid] = entry.split('\t', 1)[0]!.split(' ');
          if (type !== 'blob' || !oid || !['100644', '100755'].includes(mode!)) throw new Error('Unsafe snapshot entry');
          const bytes = Buffer.from(await git(['cat-file', 'blob', checkedRef(oid)]), 'latin1');
          target.save(bytes, mode === '100755' ? 0o755 : 0o644);
        }
      }
      return { before: before.ref, files: selected };
    });
  }
}

type Turn = { turn: number; before: string; after?: string };
type State = { done: Turn[]; redo: Turn[] };

export class Timeline {
  readonly #store: SnapshotStore;

  constructor(store: SnapshotStore) {
    this.#store = store;
  }

  #update<T>(action: (state: State) => Promise<T>) {
    return guarded(async () => {
      const path = this.#store.timelinePath;
      const state: State = existsSync(path) ? JSON.parse(await readFile(path, 'utf8')) : { done: [], redo: [] };
      const result = await action(state);
      await mkdir(dirname(path), { recursive: true });
      const temp = path + '.' + randomUUID();
      await writeFile(temp, JSON.stringify(state) + '\n');
      await rename(temp, path);
      return result;
    });
  }

  beforeTurn(turn: number) {
    return this.#update(async state => {
      const { ref } = await this.#store.capture('before turn ' + turn);
      state.done.push({ turn, before: ref });
      state.redo = [];
      return { turn, files: [] };
    });
  }

  afterTurn(turn: number) {
    return this.#update(async state => {
      const entry = state.done.at(-1);
      if (!entry || entry.turn !== turn || entry.after) throw new Error('Missing open turn');
      entry.after = (await this.#store.capture('after turn ' + turn)).ref;
      return { turn, files: await this.#store.changedFiles(entry.before, entry.after) };
    });
  }

  #move(undo: boolean) {
    return this.#update(async state => {
      const source = undo ? state.done : state.redo;
      const entry = source.pop();
      if (!entry?.after) throw new Error('No completed turn');
      const { files } = await this.#store.restore(undo ? entry.before : entry.after);
      (undo ? state.redo : state.done).push(entry);
      return { turn: entry.turn, files };
    });
  }

  undo() { return this.#move(true); }
  redo() { return this.#move(false); }
}

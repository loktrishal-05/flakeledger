import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs, {
  closeSync, constants, fchmodSync, fstatSync, linkSync, lstatSync, mkdirSync,
  openSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync, type BigIntStats,
} from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { resolveExecutable } from '../../exec-path.ts';
import { resolveInside } from './util.ts';

const inspect = (file: string) => lstatSync(file, { bigint: true, throwIfNoEntry: false });

function same(expected?: BigIntStats, actual?: BigIntStats) {
  if (expected?.dev !== actual?.dev || expected?.ino !== actual?.ino || expected?.ctimeNs !== actual?.ctimeNs) {
    throw new Error('File changed during operation');
  }
}

function regular(info: BigIntStats) {
  if (!info.isFile() || info.nlink !== 1n) throw new Error('Expected a regular, unlinked file');
}

// Node exposes junctions via lstat, but some other reparse tags look like ordinary files.
function checkAttributes(paths: string[]) {
  if (process.platform !== 'win32') return;
  const shell = resolveExecutable(join(process.env.SystemRoot!, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'));
  const script = "$ErrorActionPreference='Stop'; foreach ($p in $env:FL_PATHS.Split('|')) {" +
    "if ([IO.File]::GetAttributes($p) -band [IO.FileAttributes]::ReparsePoint) { exit 1 }}";
  execFileSync(shell, ['-NoProfile', '-NonInteractive', '-Command', script], {
    windowsHide: true, timeout: 10000, stdio: 'ignore', env: { ...process.env, FL_PATHS: paths.join('|') },
  });
}

function parents(root: string, abs: string, create: boolean) {
  const paths = [root];
  let dir = root;
  for (const part of relative(root, dirname(abs)).split(sep).filter(Boolean)) {
    dir = join(dir, part);
    const info = inspect(dir);
    if (!info && !create) break;
    if (!info) mkdirSync(dir);
    const canonical = resolve(realpathSync.native(root), relative(root, dir));
    if (!(info ?? inspect(dir))?.isDirectory() || realpathSync.native(dir) !== canonical) {
      throw new Error('Unsafe parent directory');
    }
    paths.push(dir);
  }
  return paths;
}

export function mutation(cwd: string, path: string) {
  const root = realpathSync(cwd);
  const physical = realpathSync.native(root);
  const abs = resolveInside(cwd, path);
  const local = relative(cwd, resolve(cwd, path));
  if (!local || resolve(root, local) !== abs || (process.platform === 'win32' && /[:|]/.test(local))) {
    throw new Error('Unsafe mutation path');
  }
  const chain = parents(root, abs, false);
  const anchor = chain.at(-1)!;
  const directory = inspect(anchor)!;
  const expected = inspect(abs);
  if (expected) regular(expected);

  function verify(create = false) {
    const current = inspect(anchor);
    if (directory.dev !== current?.dev || directory.ino !== current.ino || realpathSync.native(root) !== physical) {
      throw new Error('Workspace directory changed');
    }
    const paths = parents(root, abs, create);
    const info = inspect(abs);
    if (info) regular(info);
    same(expected, info);
    return paths;
  }

  function read() {
    verify();
    const fd = openSync(abs, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    try {
      same(expected, fstatSync(fd, { bigint: true }));
      verify();
      return readFileSync(fd);
    } finally {
      closeSync(fd);
    }
  }

  function save(data?: string | Buffer, mode = 0o666) {
    const paths = verify();
    if (expected) paths.push(abs);
    checkAttributes(paths);
    verify(data !== undefined);
    if (data === undefined) return unlinkSync(abs);
    const temp = join(dirname(abs), '.flake-' + randomUUID());
    const fd = openSync(temp, 'wx', expected ? 0o600 : mode);
    let staged: BigIntStats | undefined;
    try {
      try {
        staged = fstatSync(fd, { bigint: true });
        regular(staged);
        verify();
        same(staged, inspect(temp));
        writeFileSync(fd, data);
        if (expected) fchmodSync(fd, Number(expected.mode & 0o777n));
        fs.fsyncSync(fd);
        staged = fstatSync(fd, { bigint: true });
      } finally {
        closeSync(fd);
      }
      regular(staged);
      same(staged, inspect(temp));
      verify();
      // A link publishes a complete new file only if the destination is still absent.
      if (expected) renameSync(temp, abs);
      else linkSync(temp, abs);
    } finally {
      const left = inspect(temp);
      if (left && staged && left.ino === staged.ino && left.dev === staged.dev) unlinkSync(temp);
    }
  }

  return { abs, exists: !!expected, read, save };
}

export type Mutation = ReturnType<typeof mutation>;

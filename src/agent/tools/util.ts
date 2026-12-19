import { safeChildEnv } from '../../security/env.ts';
import { evaluate } from '../permissions.ts';
import { execFile } from 'node:child_process';
import { constants, lstatSync, realpathSync } from 'node:fs';
import fs, { readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { resolveExecutable } from '../../exec-path.ts';
import type { ToolContext, ToolResult } from './types.ts';

export { globToMatcher } from './matcher.ts';

function checkInside(root: string, file: string) {
  const rel = path.relative(root, file);
  if (rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
    throw new RangeError('Path outside project');
  }
}

export function resolveInside(cwd: string, p: string): string {
  if (!p.trim() || p.includes('\0')) throw new RangeError('Invalid path');
  const file = path.resolve(cwd, p);
  checkInside(cwd, file);
  let ancestor = file;
  while (!lstatSync(ancestor, { throwIfNoEntry: false })) {
    if (ancestor === path.dirname(ancestor)) throw new RangeError('Missing root');
    ancestor = path.dirname(ancestor);
  }
  // lstat finds dangling links too: realpath must fail rather than trust their parent.
  const resolved = path.resolve(realpathSync(ancestor), path.relative(ancestor, file));
  checkInside(realpathSync(cwd), resolved);
  return resolved;
}

export function accessible(cwd: string, path: string) {
  const abs = resolveInside(cwd, path);
  const decision = evaluate({ tool: 'read', kind: 'read', target: path, root: cwd, mode: 'auto' });
  if (decision.action === 'deny') throw new Error(decision.reason);
  return abs;
}

export async function checkedRead(ctx: ToolContext, abs: string) {
  const info = lstatSync(abs, { bigint: true });
  if (!info.isFile() || resolveInside(ctx.cwd, abs) !== abs) throw new Error('Not a regular workspace file');
  const handle = await fs.open(abs, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const opened = await handle.stat({ bigint: true });
    if (opened.dev !== info.dev || opened.ino !== info.ino || resolveInside(ctx.cwd, abs) !== abs) {
      throw new Error('File changed during read');
    }
    return await fs.readFile(handle, { signal: ctx.signal });
  } finally {
    await handle.close();
  }
}

export function relativeLabel(cwd: string, abs: string) {
  return path.relative(cwd, abs).split(path.sep).join('/') || '.';
}

export function capOutput(text: string, { maxBytes = 50_000, maxLines = 2_000 } = {}) {
  const lines = text.split('\n');
  const bytes = Buffer.from(lines.slice(0, maxLines).join('\n'));
  if (lines.length <= maxLines && bytes.length <= maxBytes) return { text, truncated: false };
  let end = Math.min(bytes.length, maxBytes);
  while (end > 0 && (bytes[end]! & 0xc0) === 0x80) end--;
  const prefix = bytes.toString('utf8', 0, end);
  const complete = end === bytes.length ? maxLines : prefix.split('\n').length - 1;
  return { text: `${prefix}\n[truncated: ${lines.length - complete} more lines]`, truncated: true };
}

export function output(text: string, truncated = false): ToolResult {
  const capped = capOutput(text);
  return { ok: true, output: capped.text, truncated: truncated || capped.truncated };
}

export function isBinary(buffer: Buffer) {
  return buffer.subarray(0, 8192).includes(0);
}

const excluded = new Set(['.git', 'node_modules', 'dist', 'build', 'coverage', '.venv']);
export const projectFileLimit = 50_000;

async function walk(cwd: string, signal: AbortSignal, excludedDirectories: readonly string[]) {
  const files: string[] = [];
  const pending = [cwd];
  while (pending.length && files.length < projectFileLimit) {
    signal.throwIfAborted();
    const dir = pending.pop()!;
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (excluded.has(entry.name)) continue;
      const child = path.join(dir, entry.name);
      if (entry.isDirectory() && !excludedDirectories.some(dir => path.relative(dir, child) === '')) pending.push(child);
      if (entry.isFile()) files.push(relativeLabel(cwd, child));
      if (files.length >= projectFileLimit) break;
    }
  }
  return files;
}

async function projectFiles(cwd: string, signal: AbortSignal, excludedDirectories: readonly string[]) {
  if (!hasGitAncestor(cwd)) return walk(cwd, signal, excludedDirectories);
  const git = resolveExecutable('git');
  const run = promisify(execFile);
  const { stdout } = await run(git, ['ls-files', '--cached', '--others', '--exclude-standard', '-z'],
    { cwd, signal, maxBuffer: 64 * 1024 * 1024, windowsHide: true, env: safeChildEnv(process.env, { LC_ALL: 'C' }) });
  return stdout.split('\0').filter(Boolean);
}

function hasGitAncestor(cwd: string) {
  let dir = realpathSync(cwd);
  while (true) {
    if (lstatSync(path.join(dir, '.git'), { throwIfNoEntry: false })) return true;
    const parent = path.dirname(dir);
    if (parent === dir) return false;
    dir = parent;
  }
}

export async function listProjectFiles(cwd: string, signal: AbortSignal, excludedDirectories: readonly string[] = []) {
  signal.throwIfAborted();
  const files = await projectFiles(cwd, signal, excludedDirectories);
  return [...new Set(files)].sort((a, b) => a.localeCompare(b)).slice(0, projectFileLimit);
}

export async function scopedFiles(ctx: ToolContext, scope = '.') {
  const base = relativeLabel(realpathSync(ctx.cwd), resolveInside(ctx.cwd, scope));
  const files = await listProjectFiles(ctx.cwd, ctx.signal);
  const prefix = base === '.' ? '' : `${base}/`;
  return files.filter(file => file === base || file.startsWith(prefix))
    .map(file => ({ file, local: file === base ? path.basename(file) : file.slice(prefix.length) }));
}

// Git's index may contain links, submodules and files no longer on disk.
export async function regularFile(cwd: string, file: string) {
  try {
    const abs = resolveInside(cwd, file);
    const info = await stat(abs);
    if (info.isFile()) return { abs, info };
  } catch {
    return undefined;
  }
}

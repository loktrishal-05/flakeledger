import { safeChildEnv } from '../../security/env.ts';
import { isSensitivePath } from '../sensitive.ts';
import { execFile } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, isAbsolute, resolve } from 'node:path';
import { promisify } from 'node:util';
import { resolveExecutable } from '../../exec-path.ts';
import { scrub } from '../../ledger.ts';
import { relativeLabel } from '../tools/util.ts';

const exec = promisify(execFile);

function canonical(path: string) {
  try {
    return realpathSync.native(path);
  } catch {
    return path;
  }
}

export function homeLabel(path: string) {
  const local = relativeLabel(canonical(homedir()), canonical(path));
  if (local === '.') return '~';
  return isAbsolute(local) ? `…/${basename(path)}` : `~/${local}`;
}

async function gitFields(cwd: string) {
  const run = async (...args: string[]) => {
    const { stdout } = await exec(resolveExecutable('git'), args, {
      cwd, timeout: 2_000, windowsHide: true, env: safeChildEnv(process.env, { LC_ALL: 'C' }),
    });
    return stdout;
  };
  try {
    if ((await run('rev-parse', '--is-inside-work-tree')).trim() !== 'true') return ['Git repo: no'];
  } catch (error) {
    const stderr = (error as { stderr?: string }).stderr;
    return stderr?.includes('not a git repository') ? ['Git repo: no'] : [];
  }
  const [branch, status] = await Promise.allSettled([
    run('branch', '--show-current'),
    run('--no-optional-locks', 'status', '--porcelain=v1', '-z', '--no-renames', '--untracked-files=all'),
  ]);
  const fields = ['Git repo: yes'];
  if (branch.status === 'fulfilled') fields.push(`Branch: ${branch.value.trim() || '(detached)'}`);
  if (status.status === 'fulfilled') fields.push(`Dirty files: ${status.value.split('\0').length - 1}`);
  return fields;
}

type EnvironmentOptions = {
  cwd: string; platform?: string; shell?: string; date?: string | Date; git?: boolean;
};

export async function environmentBlock({
  cwd, platform = process.platform, shell = process.env.SHELL ?? process.env.ComSpec,
  date = new Date(), git = true,
}: EnvironmentOptions) {
  const [entries, fields] = await Promise.all([
    readdir(cwd, { withFileTypes: true }).catch(() => undefined),
    git ? gitFields(cwd) : [],
  ]);
  const lines = [`Working directory: ${homeLabel(resolve(cwd))}`, `Platform: ${platform}`,
    `Date: ${typeof date === 'string' ? date : date.toLocaleDateString('sv-SE')}`, ...fields];
  if (shell) lines.push(`Shell: ${basename(shell)}`);
  if (entries) {
    const names = entries.sort((a, b) => a.name.localeCompare(b.name)).slice(0, 40)
      .map(entry => entry.name + (entry.isDirectory() ? '/' : '') + (isSensitivePath(entry.name, cwd) ? ' [protected]' : ''));
    lines.push(`Top-level entries: ${names.join(', ') || '(empty)'}`);
  }
  return `<environment>\n${scrub(lines.join('\n')).replaceAll('</environment>', '&lt;/environment>')}\n</environment>`;
}

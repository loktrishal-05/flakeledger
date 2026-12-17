import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { resolveExecutable } from '../../src/exec-path.ts';
import { environment } from '../../src/omega/tirion.ts';

export function repository(t: { after(cleanup: () => void): void }, cli = false, demo = false) {
  // Copied CLI sources resolve installed dependencies from an ancestor, without symlinks.
  const root = cli ? resolve('tmp') : tmpdir();
  mkdirSync(root, { recursive: true });
  const repoDir = mkdtempSync(join(root, 'fixer-'));
  t.after(() => rmSync(repoDir, { recursive: true, force: true, maxRetries: 3 }));
  if (demo) cpSync('examples/demo-shop', repoDir, { recursive: true });
  else cpSync('fixture', join(repoDir, 'fixture'), { recursive: true });
  if (cli) {
    for (const path of ['src', 'bin', 'package.json']) cpSync(path, join(repoDir, path), { recursive: true });
  }
  // Recovery compares run keys (including the commit SHA) across independent repositories.
  const date = '2026-01-01T00:00:00Z';
  const git = (...args: string[]) => execFileSync(resolveExecutable('git'), ['-c', 'user.name=Fixture', '-c',
    'user.email=fixture@example.invalid', ...args], { cwd: repoDir, env: { ...environment(), GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date }, encoding: 'utf8' }).trim();
  git('init', '-q');
  git('config', 'core.autocrlf', 'false');
  git('add', demo ? '.' : 'fixture');
  const baseCommit = git('commit-tree', git('write-tree'), '-m', 'Fixture snapshot');
  git('update-ref', 'HEAD', baseCommit);
  return { repoDir, baseCommit, git };
}

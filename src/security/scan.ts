import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { basename, join } from 'node:path';
import { resolveExecutable } from '../exec-path.ts';
import { isLocalLockOwner } from '../run-lock.ts';
import { redact } from './redact.ts';

function inspect(text: string, label: string) {
  if (text.includes('\0')) return [label + ':1:binary'];
  if (redact(text) === text) return [];
  const issues: string[] = [];
  for (const [index, line] of text.split('\n').entries()) {
    const safe = redact(line);
    if (safe === line) continue;
    const kind = /\[REDACTED:(\w+)\]/.exec(safe)?.[1] ?? 'secret';
    issues.push([label, index + 1, kind].join(':'));
  }
  return issues.length ? issues : [label + ':1:multiline'];
}

function scanPath(path: string, name: string, root = false): string[] {
  const label = redact(name).replaceAll(/[\r\n]/g, '_');
  const stat = lstatSync(path);
  if (stat.isDirectory()) {
    return readdirSync(path, { withFileTypes: true })
      .filter(child => !(root && child.name === '.git' && child.isDirectory()))
      .flatMap(child => scanPath(join(path, child.name), join(name, child.name)));
  }
  if (!stat.isFile()) return [label + ':1:unsupported'];
  const text = new TextDecoder('utf8', { fatal: true }).decode(readFileSync(path));
  // Only the current process's lock nonce is metadata. Scan its value and every other field.
  const content = basename(path) === '.lock'
    ? text.replace(/"token"\s*:\s*"([a-f0-9-]{36})"/g, (field, nonce) =>
      isLocalLockOwner(nonce) ? '"ownerId":"' + nonce + '"' : field)
    : text;
  return inspect(content, label);
}

export function scanForPublication(input: string | string[]): string[] {
  try {
    return typeof input === 'string' ? inspect(input, 'PR') : input.flatMap(path => scanPath(path, basename(path), true));
  } catch {
    return ['publication:1:scanner-error'];
  }
}

function staged(cwd: string) {
  const diff = execFileSync(resolveExecutable('git'),
    ['diff', '--cached', '--no-ext-diff', '--no-textconv', '--no-color', '-U0'], {
      cwd, windowsHide: true, timeout: 30000, maxBuffer: 32 << 20, stdio: ['ignore', 'pipe', 'ignore'],
    });
  return scanStagedDiff(new TextDecoder('utf8', { fatal: true }).decode(diff));
}

export function scanStagedDiff(diff: string) {
  let name = 'staged';
  let number = 0;
  const issues: string[] = [];
  for (const line of diff.split('\n')) {
    if (line.startsWith('diff --git ')) number = 0;
    if (!number && line.startsWith('+++ ')) name = redact(line.slice(4));
    else if (line.startsWith('Binary files ')) issues.push('staged:1:binary');
    else if (line.startsWith('@@ ')) number = Number.parseInt(line.split('+')[1]!, 10);
    else if (number && line.startsWith('+')) {
      const content = line.slice(1);
      issues.push(...inspect(content, name).map(issue => issue.replace(':1:', ':' + number + ':')));
      number++;
    }
  }
  return issues;
}

export function publicationIssues(cwd: string, text = '', runDir?: string) {
  try {
    const entries = readdirSync(cwd);
    const paths = ['runs', 'dev-log'].filter(name => entries.includes(name)).map(name => join(cwd, name));
    if (runDir && runDir !== cwd) paths.push(runDir);
    return [...scanForPublication(paths), ...scanForPublication(text), ...staged(cwd)];
  } catch {
    return ['publication:1:scanner-error'];
  }
}

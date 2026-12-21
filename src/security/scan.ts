import childProcess, { execFileSync, type SpawnSyncReturns } from 'node:child_process';
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { basename, join, relative, resolve, sep } from 'node:path';
import { nodeScript, resolveExecutable } from '../exec-path.ts';
import { environment } from '../omega/tirion.ts';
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

// --max-file-bytes cannot raise Tirion's default beyond 8 MiB.
const tirionLimit = 8 << 20;

function scanPath(path: string, name: string, root = false, oversized?: Set<string>): string[] {
  const label = redact(name).replaceAll(/[\r\n]/g, '_');
  const stat = lstatSync(path);
  if (stat.isDirectory()) {
    return readdirSync(path, { withFileTypes: true })
      .filter(child => !(root && child.name === '.git' && child.isDirectory()))
      .flatMap(child => scanPath(join(path, child.name), join(name, child.name), false, oversized));
  }
  if (!stat.isFile()) return [label + ':1:unsupported'];
  if (stat.size > tirionLimit) oversized?.add(resolve(path));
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

function skipped() {
  console.warn('tirion-secrets:skipped (executable unavailable)');
}

function oversizedCandidateFiles(cwd: string, oversized: Set<string>) {
  const files = execFileSync(resolveExecutable('git'), ['ls-files', '-z'], {
    cwd, windowsHide: true, timeout: 30000, maxBuffer: 32 << 20, stdio: ['ignore', 'pipe', 'ignore'],
  });
  const issues: string[] = [];
  for (const name of new TextDecoder('utf8', { fatal: true }).decode(files).split('\0')) {
    if (!name) continue;
    const path = resolve(cwd, name);
    if (oversized.has(path)) continue;
    const stat = lstatSync(path, { throwIfNoEntry: false });
    if (stat?.isFile() && stat.size > tirionLimit) issues.push(...scanPath(path, name, false, oversized));
  }
  return issues;
}

function exclusions(root: string, oversized: Set<string>) {
  const args: string[] = [];
  for (const file of oversized) {
    const name = relative(root, file).split(sep).join('/');
    if (name.startsWith('../') || resolve(root, name) !== file) continue;
    // Escape glob operators so a filename cannot hide other files.
    args.push('--exclude', name.replace(/[\\*?\[\]{}]/g, '\\$&'));
  }
  return args;
}

function parseScan(stdout: string) {
  const { data } = JSON.parse(stdout);
  const omitted = data.omitted_findings ?? 0;
  if (!Array.isArray(data.findings) || !Number.isSafeInteger(omitted) || omitted < 0 ||
      typeof data.complete !== 'boolean') throw new Error('Invalid scan result');
  return { found: data.findings.length + omitted, complete: data.complete };
}

function classifyScan(result: SpawnSyncReturns<string>, issues: string[]) {
  // Exit 1 can indicate findings or incomplete coverage. Never forward raw output.
  try {
    const { found, complete } = parseScan(result.stdout);
    const expected = result.status === 0 || (found > 0 && result.status === 1);
    if (!complete || !expected || result.error) issues.push('tirion-secrets:incomplete');
    return found;
  } catch {
    issues.push('tirion-secrets:scanner-error');
    return 0;
  }
}

function failedToStart(result: SpawnSyncReturns<string>) {
  return result.error && !result.pid && (result.error as NodeJS.ErrnoException).code !== 'ETIMEDOUT';
}

function tirionIssues(runDir: string, cwd: string, oversized: Set<string>) {
  const command = (process.env.FLAKELEDGER_TIRION ?? 'tirion').trim();
  const script = nodeScript(command);
  let executable: string;
  try {
    executable = resolveExecutable(script ? process.execPath : command);
  } catch {
    skipped();
    return [];
  }
  const paths = new Set([resolve(runDir), resolve(cwd)]);
  const issues = oversizedCandidateFiles(cwd, oversized);
  if (oversized.size) console.warn(`tirion-secrets: ${oversized.size} oversized files left to FlakeLedger's scanner`);
  let count = 0;
  for (const path of paths) {
    const args = [...(script ? [resolve(script)] : []), 'secrets', 'scan', path, '--json'];
    // New run artifacts aren't necessarily tracked. The candidate scan covers Git's index paths.
    if (path === resolve(runDir)) args.push('--untracked');
    args.push(...exclusions(path, oversized));
    const result = childProcess.spawnSync(executable, args, { encoding: 'utf8', timeout: 60_000, killSignal: 'SIGKILL',
      env: environment(), windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 32 << 20 });
    if (failedToStart(result)) {
      skipped();
      break;
    }
    count += classifyScan(result, issues);
  }
  if (count) issues.unshift(`tirion-secrets:${count}`);
  return issues;
}

export function publicationIssues(cwd: string, text = '', runDir?: string) {
  try {
    const entries = readdirSync(cwd);
    const paths = ['runs', 'dev-log'].filter(name => entries.includes(name)).map(name => join(cwd, name));
    if (runDir && !paths.some(path => resolve(runDir).startsWith(resolve(path) + sep))) paths.push(runDir);
    const oversized = new Set<string>();
    const issues = paths.flatMap(path => scanPath(path, basename(path), true, oversized));
    issues.push(...scanForPublication(text), ...staged(cwd));
    if (runDir) issues.push(...tirionIssues(runDir, cwd, oversized));
    return issues;
  } catch {
    return ['publication:1:scanner-error'];
  }
}

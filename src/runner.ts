import { canonicalDir } from './cleanup.ts';
import { safeChildEnv } from './security/env.ts';
import { spawn } from 'node:child_process';
import { addAbortListener } from 'node:events';
import { pythonCommand, resolveExecutable } from './exec-path.ts';
import { killTree } from './kill-tree.ts';
import { relative, resolve, sep } from 'node:path';
import { testPath } from './target.ts';
import { loadManifest } from './manifest.ts';
import { frameworkCommand, frameworkReport, retriesOff, retriesOffPlugin, type Framework } from './frameworks.ts';
import { sandboxCommand, sandboxGraceMs } from './sandbox.ts';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export interface AttemptResult {
  testId: string;
  seed: number;
  /** Zero-based reporter position, or null without a reliable finish record. */
  order: number | null;
  outcome: 'pass' | 'fail' | 'error';
  startedAt: string;
  endedAt: string;
  durationMs: number;
  outputTail: string;
  exitCode?: number;
}

type Report = Pick<AttemptResult, 'order' | 'outcome' | 'outputTail'>;

function errorReport(outputTail: string): Report {
  return { order: null, outcome: 'error', outputTail };
}
const root = resolve(import.meta.dirname, '..');
const inventory = loadManifest();

function tail(text: string) {
  const bytes = Buffer.from(text);
  let start = Math.max(0, bytes.length - 2048);
  while (start < bytes.length && (bytes[start]! & 0xc0) === 0x80) start++;
  return bytes.toString('utf8', start);
}

// An exit of 1 is normal only when explained by a reported test failure.
export function parseReports(ids: string[], stdout: string, code: number | null): Report[] {
  const reports = new Map<string, Report>();
  const invalid = (outputTail: string) => ids.map(() => errorReport(outputTail));
  let failed = false;
  try {
    for (const line of stdout.replace(/\n$/, '').split('\n')) {
      const { name, outcome, message, harnessError } = JSON.parse(line);
      if (harnessError) return invalid('Test process or harness failed');
      const id = ids.find(id => id.slice(id.indexOf('#') + 1) === name);
      if (!id || reports.has(id) || typeof message !== 'string' ||
          (outcome !== 'pass' && outcome !== 'fail')) return invalid('Invalid reporter record');
      reports.set(id, { order: reports.size, outcome, outputTail: tail(message) });
      failed ||= outcome === 'fail';
    }
  } catch {
    return invalid('Invalid reporter JSON');
  }
  if (code !== (failed ? 1 : 0)) return invalid(`Unexpected test process exit: ${code}`);
  return ids.map(id => reports.get(id) ?? errorReport('Missing test result'));
}

// A target inventory names files, not test titles. Count one observation per file,
// even for duplicate titles and nested suites. Never infer a pass from exit alone.
export function fileReport(stdout: string, code: number | null): Report {
  const invalid = errorReport('Incomplete or invalid target test run');
  let completed = false;
  let failure: string | undefined;
  try {
    for (const line of stdout.trimEnd().split('\n')) {
      const { harnessError, outcome, message, testLevel } = JSON.parse(line);
      completed ||= testLevel === true;
      if (harnessError || typeof message !== 'string' || !['pass', 'fail'].includes(outcome)) return invalid;
      if (outcome === 'fail') failure ??= message;
    }
  } catch {
    return invalid;
  }
  const failed = failure !== undefined;
  if (!completed || code !== (failed ? 1 : 0)) return invalid;
  return { order: 0, outcome: failed ? 'fail' : 'pass', outputTail: tail(failure ?? '') };
}

export async function runFile({
  file, seed, timeoutMs, target = false, worktree = root, execPath = process.execPath, maxOutputBytes = 1024 * 1024,
  signal, framework = 'node', sandbox,
}: {
  file: string; seed: number; timeoutMs: number;
  target?: boolean; worktree?: string; execPath?: string; maxOutputBytes?: number;
  signal?: AbortSignal; framework?: Framework;
  /** Docker image. Unset runs the test directly on this machine. */
  sandbox?: string;
}): Promise<AttemptResult[]> {
  signal?.throwIfAborted();
  const path = relative(root, resolve(root, file)).split(sep).join('/');
  const ids = target ? [testPath(worktree, file)] : inventory.map(entry => entry.testId).filter(id => id.startsWith(`${path}#`));
  if (!ids.length) throw new Error('File is not in the fixture manifest');
  if (!Number.isSafeInteger(seed) || !Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2 ** 31 - 1) {
    throw new RangeError('Expected an integer seed and positive timer interval');
  }

  if (!Number.isSafeInteger(maxOutputBytes) || maxOutputBytes < 1) {
    throw new RangeError('Expected a positive byte limit');
  }

  const start = new Date();
  function finish(reports: Report[], stderr = ''): AttemptResult[] {
    const end = new Date();
    return ids.map((testId, index) => {
      const report = reports[index]!;
      return {
        testId, seed, ...report,
        startedAt: start.toISOString(), endedAt: end.toISOString(),
        durationMs: end.getTime() - start.getTime(),
        outputTail: report.outcome === 'error'
          ? tail(`${stderr}\n${report.outputTail}`.trim()) : report.outputTail,
      };
    });
  }

  if (framework !== 'node' && !target) throw new RangeError('Only target repositories can choose a test framework');
  // The report travels through a private file, so test output cannot forge or corrupt it.
  const scratch = framework === 'node' ? undefined : mkdtempSync(join(tmpdir(), 'flakeledger-run-'));
  const reportPath = scratch && join(scratch, 'report');
  if (framework === 'pytest') writeFileSync(join(scratch!, `${retriesOff}.py`), retriesOffPlugin);
  let container: ReturnType<typeof sandboxCommand> | undefined;
  const launch = () => {
    if (sandbox) {
      if (scratch) chmodSync(scratch, 0o777); // The container writes its report as another user.
      container = sandboxCommand({ image: sandbox, worktree, file: target ? file : path, seed, timeoutMs, framework, target, scratch });
      return spawn(resolveExecutable('docker'), container.args, { detached: process.platform !== 'win32', windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'], env: safeChildEnv() });
    }
    const run = framework === 'node' ? { command: execPath, env: {},
      args: ['--test', `--test-reporter=${new URL('./reporter.ts', import.meta.url).href}`, target ? `./${file}` : path] }
      : frameworkCommand(framework, { cwd: worktree, file, seed, report: reportPath! });
    return spawn(run.command === 'python' ? pythonCommand() : resolveExecutable(run.command), run.args, {
      cwd: canonicalDir(worktree),
      detached: process.platform !== 'win32',
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      // Do not inherit secrets, NODE_OPTIONS or the parent's NODE_TEST_CONTEXT.
      // The person's PYTHONPATH is never passed on; this one is our own folder.
      env: Object.assign(safeChildEnv({}, { PATH: process.platform === 'win32' ? '' : '/usr/bin:/bin',
        FLAKE_SEED: String(seed), FLAKELEDGER_FILE_MODE: target ? '1' : undefined, SystemRoot: process.env.SystemRoot,
        ...run.env, ...(scratch && { TEMP: scratch, TMP: scratch, TMPDIR: scratch, HOME: scratch }) }), framework === 'pytest' && { PYTHONPATH: scratch }),
    });
  };
  let child;
  try {
    child = launch();
  } catch (error) {
    if (scratch) rmSync(scratch, { recursive: true, force: true });
    return finish(ids.map(() => errorReport(`Spawn failed: ${String(error)}`)));
  }

  let problem = '';
  const stop = (reason: string) => {
    if (problem) return;
    problem = reason;
    container?.stop();
    killTree(child, 5000);
  };
  const capture = (stream: 'stdout' | 'stderr') => {
    const chunks: Buffer[] = [];
    let bytes = 0;
    child[stream].on('data', (chunk: Buffer) => {
      if (problem) return;
      bytes += chunk.length;
      // With a report file the output is only read to explain an error, so its end is enough and a noisy suite can go on.
      if (scratch) {
        while (bytes > maxOutputBytes && chunks.length) bytes -= chunks.shift()!.length;
      } else if (bytes > maxOutputBytes) {
        stop(`${stream} exceeded ${maxOutputBytes} byte limit`);
        return;
      }
      chunks.push(chunk);
    });
    return () => Buffer.concat(chunks).toString('utf8');
  };
  const stdout = capture('stdout');
  const stderr = capture('stderr');
  child.on('error', error => { problem ||= error.message; });
  const timer = setTimeout(() => stop(`Timeout after ${timeoutMs} ms`), timeoutMs + (sandbox ? sandboxGraceMs : 0));
  const abort = signal && addAbortListener(signal, () => stop('Aborted'));
  const code = await new Promise<number | null>(resolve => child.once('close', resolve));
  clearTimeout(timer);
  abort?.[Symbol.dispose]();
  if (sandbox && code === 137) problem ||= `Timeout after ${timeoutMs} ms or out of memory`;
  if (sandbox && (code === 125 || code === 126 || code === 127)) problem ||= `Sandbox could not start the test (exit ${code})`;
  let text = '';
  if (scratch) {
    try { text = readFileSync(reportPath!, 'utf8'); } catch { problem ||= `${framework} wrote no report (exit ${code}): ${tail(stdout())}`; }
    rmSync(scratch, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  }
  if (problem) return finish(ids.map(() => errorReport(problem)), stderr());
  const reports = framework !== 'node' ? [frameworkReport(framework, text, code)].map(row => ({ ...row, outputTail: tail(row.outputTail) }))
    : target ? [fileReport(stdout(), code)] : parseReports(ids, stdout(), code);
  const results = finish(reports, stderr());
  if (target && code !== null && code !== 0) results[0]!.exitCode = code;
  return results;
}

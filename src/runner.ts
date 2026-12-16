import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { relative, resolve, sep } from 'node:path';
import { loadManifest } from './manifest.ts';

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

function killTree(child: ChildProcess) {
  if (!child.pid) return;
  if (process.platform === 'win32') {
    const result = spawnSync('taskkill', ['/T', '/F', '/PID', String(child.pid)], {
      timeout: 5000, windowsHide: true, stdio: 'ignore',
    });
    if (result.status !== 0) child.kill('SIGKILL');
  } else {
    try {
      process.kill(-child.pid, 'SIGKILL');
    } catch {
      child.kill('SIGKILL');
    }
  }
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

export async function runFile({
  file, seed, timeoutMs, execPath = process.execPath, maxOutputBytes = 1024 * 1024,
}: {
  file: string; seed: number; timeoutMs: number;
  execPath?: string; maxOutputBytes?: number;
}): Promise<AttemptResult[]> {
  const path = relative(root, resolve(root, file)).split(sep).join('/');
  const ids = inventory.map(entry => entry.testId).filter(id => id.startsWith(`${path}#`));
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

  const launch = () => spawn(execPath, ['--test', '--test-reporter=./src/reporter.ts', path], {
    cwd: root,
    detached: process.platform !== 'win32',
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    // Do not inherit secrets, NODE_OPTIONS or the parent's NODE_TEST_CONTEXT.
    env: { FLAKE_SEED: String(seed), SystemRoot: process.env.SystemRoot },
  });
  let child;
  try {
    child = launch();
  } catch (error) {
    return finish(ids.map(() => errorReport(`Spawn failed: ${String(error)}`)));
  }

  let problem = '';
  const stop = (reason: string) => {
    if (problem) return;
    problem = reason;
    killTree(child);
  };
  const capture = (stream: 'stdout' | 'stderr') => {
    const chunks: Buffer[] = [];
    let bytes = 0;
    child[stream].on('data', (chunk: Buffer) => {
      if (problem) return;
      bytes += chunk.length;
      if (bytes > maxOutputBytes) {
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
  const timer = setTimeout(() => stop(`Timeout after ${timeoutMs} ms`), timeoutMs);
  const code = await new Promise<number | null>(resolve => child.once('close', resolve));
  clearTimeout(timer);
  const reports = problem ? ids.map(() => errorReport(problem)) : parseReports(ids, stdout(), code);
  return finish(reports, stderr());
}

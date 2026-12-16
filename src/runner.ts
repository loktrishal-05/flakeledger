import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { relative, resolve, sep } from 'node:path';
import { loadManifest } from './manifest.ts';

export interface AttemptResult {
  testId: string;
  seed: number;
  outcome: 'pass' | 'fail' | 'error';
  startedAt: string;
  endedAt: string;
  durationMs: number;
  outputTail: string;
}

type Report = Pick<AttemptResult, 'outcome' | 'outputTail'>;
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
  const invalid = (outputTail: string) => ids.map(() => ({ outcome: 'error' as const, outputTail }));
  let failed = false;
  try {
    for (const line of stdout.replace(/\n$/, '').split('\n')) {
      const { name, outcome, message, harnessError } = JSON.parse(line);
      if (harnessError) return invalid('Test process or harness failed');
      const id = ids.find(id => id.slice(id.indexOf('#') + 1) === name);
      if (!id || reports.has(id) || typeof message !== 'string' ||
          (outcome !== 'pass' && outcome !== 'fail')) return invalid('Invalid reporter record');
      reports.set(id, { outcome, outputTail: tail(message) });
      failed ||= outcome === 'fail';
    }
  } catch {
    return invalid('Invalid reporter JSON');
  }
  if (code !== (failed ? 1 : 0)) return invalid(`Unexpected test process exit: ${code}`);
  return ids.map(id => reports.get(id) ?? { outcome: 'error', outputTail: 'Missing test result' });
}

export async function runFile({ file, seed, timeoutMs }: {
  file: string; seed: number; timeoutMs: number;
}): Promise<AttemptResult[]> {
  const path = relative(root, resolve(root, file)).split(sep).join('/');
  const ids = inventory.map(entry => entry.testId).filter(id => id.startsWith(`${path}#`));
  if (!ids.length) throw new Error('File is not in the fixture manifest');
  if (!Number.isSafeInteger(seed) || !Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2 ** 31 - 1) {
    throw new RangeError('Expected an integer seed and positive timer interval');
  }

  const start = new Date();
  const child = spawn(process.execPath, ['--test', '--test-reporter=./src/reporter.ts', path], {
    cwd: root,
    detached: process.platform !== 'win32',
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    // Do not inherit secrets, NODE_OPTIONS or the parent's NODE_TEST_CONTEXT.
    env: { FLAKE_SEED: String(seed), SystemRoot: process.env.SystemRoot },
  });
  let stdout = '';
  let stderr = '';
  let problem = '';
  child.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk; });
  child.stderr.setEncoding('utf8').on('data', chunk => { stderr = tail(stderr + chunk); });
  child.on('error', error => { problem ||= error.message; });
  const timer = setTimeout(() => {
    problem = `Timeout after ${timeoutMs} ms`;
    killTree(child);
  }, timeoutMs);
  const code = await new Promise<number | null>(resolve => child.once('close', resolve));
  clearTimeout(timer);
  const end = new Date();
  const reports = parseReports(ids, stdout, code);
  return ids.map((testId, index) => {
    const report = reports[index]!;
    return {
      testId, seed,
      startedAt: start.toISOString(), endedAt: end.toISOString(),
      durationMs: end.getTime() - start.getTime(),
      outcome: problem ? 'error' : report.outcome,
      outputTail: problem || report.outcome === 'error'
        ? tail(`${stderr}\n${problem || report.outputTail}`.trim()) : report.outputTail,
    };
  });
}

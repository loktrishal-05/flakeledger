import { spawn, spawnSync } from 'node:child_process';
import { CommandSubagentRunner } from '@future-agi/omega-core/subagents';
import type { Sandbox } from '@future-agi/omega-core';

const allowed = /^(?:PATH|PATHEXT|SystemRoot|ComSpec|TEMP|TMP|HOME|USERPROFILE|APPDATA|LOCALAPPDATA|LANG|TZ|TIRION_.*)$/i;

export function environment() {
  return Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] =>
    entry[1] !== undefined && allowed.test(entry[0]) && !/_(TOKEN|KEY|PAT|SECRET)$/i.test(entry[0])));
}

// Node forwards coverage settings and libuv on Windows fills in missing login
// variables from the parent even with an explicit env. Only mask these for the
// synchronous spawn call, never while waiting for the command to finish.
function spawnIsolated(command: string, args: readonly string[], cwd: string | undefined) {
  const implicit = ['NODE_V8_COVERAGE'];
  const windows = process.platform === 'win32';
  if (windows) implicit.push('HOMEDRIVE', 'HOMEPATH', 'LOGONSERVER', 'SYSTEMDRIVE', 'USERDOMAIN', 'USERNAME', 'WINDIR');
  const saved: Record<string, string> = {};
  try {
    for (const key of implicit) {
      const value = process.env[key];
      if (value === undefined) continue;
      saved[key] = value;
      delete process.env[key];
    }
    return spawn(command, args, { cwd, env: environment(), windowsHide: true, detached: !windows,
      stdio: ['ignore', 'pipe', 'ignore'] });
  } finally {
    Object.assign(process.env, saved);
  }
}

async function unavailable(): Promise<never> {
  throw new Error('Command-only sandbox');
}

// Own the process handle: no inherited sandbox environment, and timeout/cancellation
// must terminate descendants holding the checkout or its output pipes open.
const sandbox: Sandbox = {
  mode: 'local', readFile: unavailable, writeFile: unavailable, listFiles: unavailable,
  run({ command, args, cwd, timeoutMs, signal }) {
    return new Promise(resolve => {
      if (signal?.aborted) {
        resolve({ exitCode: 130, cancelled: true, timedOut: false, stdout: '', stderr: '' });
        return;
      }
      const windows = process.platform === 'win32';
      const child = spawnIsolated(command, args ?? [], cwd);
      let stdout = '';
      child.stdout.setEncoding('utf8').on('data', chunk => { stdout = (stdout + chunk).slice(-1024 * 1024); });
      let stopped: 'timeout' | 'cancel' | undefined;
      function stop(reason: 'timeout' | 'cancel') {
        if (stopped || !child.pid) return;
        stopped = reason;
        if (windows) {
          const killer = spawnSync('taskkill', ['/T', '/F', '/PID', String(child.pid)],
            { windowsHide: true, timeout: 3000, stdio: 'ignore' });
          if (killer.status !== 0) child.kill('SIGKILL');
        } else {
          try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); }
        }
        child.stdout.destroy();
      }
      const cancel = () => stop('cancel');
      signal?.addEventListener('abort', cancel, { once: true });
      const timer = setTimeout(() => stop('timeout'), timeoutMs);
      child.on('error', () => { /* close follows a failed spawn */ });
      child.once('close', (code, termination) => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', cancel);
        const timedOut = stopped === 'timeout';
        const cancelled = stopped === 'cancel';
        resolve({ exitCode: cancelled ? 130 : timedOut || termination === 'SIGTERM' ? 143 : code ?? 1,
          stdout, stderr: '', timedOut, cancelled });
      });
    });
  },
};

export function runTirion(command: string, args: string[], cwd: string, timeoutMs: number, signal?: AbortSignal) {
  return new CommandSubagentRunner().run({
    task: 'Propose a bounded fixture repair', stdin: '', sandbox, cwd, timeoutMs, signal, traceValueFree: true,
    profile: { id: 'fixer', name: 'Tirion', runtime: 'code-agent', command, args },
  });
}

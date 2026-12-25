import { spawn } from 'node:child_process';
import { resolveExecutable } from '../exec-path.ts';
import { scrub } from '../ledger.ts';
import { killTree } from '../kill-tree.ts';
import { CommandSubagentRunner } from '@future-agi/omega-core/subagents';
import type { Sandbox } from '@future-agi/omega-core';

const allowed = /^(?:PATH|PATHEXT|SystemRoot|ComSpec|TEMP|TMP|HOME|USERPROFILE|APPDATA|LOCALAPPDATA|LANG|TZ|TIRION_.*)$/i;

export function environment(env = process.env) {
  return Object.fromEntries(Object.entries(env).filter((entry): entry is [string, string] =>
    entry[1] !== undefined && allowed.test(entry[0]) && !/_(TOKEN|KEY|PAT|SECRET)$/i.test(entry[0])));
}

// Node forwards coverage settings and libuv on Windows fills in missing login
// variables from the parent even with an explicit env. Only mask these for the
// synchronous spawn call, never while waiting for the command to finish.
interface AgentProfile {
  id: string;
  name: string;
  command: string;
  args: string[];
  stdin?: string | Buffer;
  captureStderr?: boolean | 'fixer';
  env?: Record<string, string>;
  terminateDescendants?: boolean;
  onSpawn?: () => void;
  onOutput?: (chunk: string) => void;
}

export function agentEnvironment(id: string, source = process.env) {
  const env = environment(source);
  if (id !== 'fixer' && id !== 'tirion') {
    for (const key of Object.keys(env)) if (/^TIRION_/i.test(key)) delete env[key];
  }
  if (id === 'codex') {
    if (source.CODEX_HOME) env.CODEX_HOME = source.CODEX_HOME;
    // Codex's Windows MXC sandbox needs these variables to access the workspace.
    for (const key of ['SYSTEMDRIVE', 'WINDIR', 'USERNAME', 'USERDOMAIN', 'ProgramData', 'ProgramFiles', 'COMPUTERNAME']) {
      const value = source[key];
      if (value !== undefined) env[key] = value;
    }
  }
  if (id === 'opencode') {
    env.OPENCODE_DISABLE_PROJECT_CONFIG = 'true';
    env.OPENCODE_CONFIG_CONTENT = JSON.stringify({ permission: { '*': 'deny', read: 'allow', glob: 'allow',
      grep: 'allow', edit: 'allow', external_directory: 'deny', bash: 'deny', webfetch: 'deny', websearch: 'deny' } });
  }
  return env;
}

function spawnIsolated(command: string, args: readonly string[], cwd: string | undefined, id: string, extra?: Record<string, string>) {
  const env = { ...agentEnvironment(id), ...extra };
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
    return spawn(resolveExecutable(command), args, { cwd, env, windowsHide: true, detached: !windows,
      stdio: ['pipe', 'pipe', 'pipe'] });
  } finally {
    Object.assign(process.env, saved);
  }
}

function diagnosticTail(stderr: string) {
  const bytes = Buffer.from(scrub(stderr));
  let start = Math.max(0, bytes.length - 2048);
  // Skip any continuation bytes at the cut so the tail stays valid UTF-8.
  while (start < bytes.length && (bytes[start]! & 0xc0) === 0x80) start++;
  return bytes.toString('utf8', start);
}

async function unavailable(): Promise<never> {
  throw new Error('Command-only sandbox');
}

// Own the process handle: no inherited sandbox environment, and timeout/cancellation
// must terminate descendants holding the checkout or its output pipes open.
const sandboxFor = ({ id, env, onOutput, stdin, captureStderr, terminateDescendants }: AgentProfile, onSpawn: () => void): Sandbox => ({
  mode: 'local', readFile: unavailable, writeFile: unavailable, listFiles: unavailable,
  run({ command, args, cwd, timeoutMs, signal }) {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        resolve({ exitCode: 130, cancelled: true, timedOut: false, stdout: '', stderr: '' });
        return;
      }
      const child = spawnIsolated(command, args ?? [], cwd, id, env);
      // A CLI may close its input early (including on a failed spawn).
      child.stdin.on('error', () => {}).end(stdin);
      let stdout = '', stderr = '';
      if (captureStderr) child.stderr.setEncoding('utf8').on('data', chunk => { stderr = (stderr + chunk).slice(-4096); });
      else child.stderr.resume();
      child.stdout.setEncoding('utf8').on('data', chunk => {
        try { onOutput?.(chunk); } catch (error) { stop('cancel'); reject(error); }
        stdout = (stdout + chunk).slice(-1024 * 1024);
      });
      let stopped: 'timeout' | 'cancel' | undefined;
      function stop(reason: 'timeout' | 'cancel') {
        if (stopped || !child.pid) return;
        stopped = reason;
        killTree(child, 3000);
        child.stdout.destroy();
        child.stderr.destroy();
      }
      const cancel = () => stop('cancel');
      signal?.addEventListener('abort', cancel, { once: true });
      const timer = setTimeout(() => stop('timeout'), timeoutMs);
      child.once('spawn', onSpawn);
      // A worker can exit while descendants still hold pipes or checkout handles.
      if (terminateDescendants) child.once('exit', () => {
        if (!stopped) killTree(child, 3000);
      });
      child.on('error', error => { if (!child.pid) stderr = error.message; });
      child.once('close', (code, termination) => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', cancel);
        const timedOut = stopped === 'timeout';
        const cancelled = stopped === 'cancel';
        resolve({ exitCode: cancelled ? 130 : timedOut || termination === 'SIGTERM' ? 143 : code ?? 1,
          stdout, timedOut, cancelled, stderr: captureStderr === 'fixer' ? diagnosticTail(stderr)
            : captureStderr && code !== 0 ? scrub(stderr).slice(-512) : '' });
      });
    });
  },
});

export async function runAgent(profile: AgentProfile, cwd: string, timeoutMs: number, signal?: AbortSignal) {
  const { id, name, command, args } = profile;
  // Omega maps both launch exceptions and worker failures to nonzero exits.
  let spawned = false;
  const sandbox = sandboxFor(profile, () => { spawned = true; profile.onSpawn?.(); });
  const result = await new CommandSubagentRunner().run({
    task: 'Propose a bounded test repair', stdin: '', sandbox, cwd, timeoutMs, signal, traceValueFree: true,
    profile: { id, name, runtime: 'code-agent', command, args },
  });
  return { ...result, spawned };
}

export function runTirion(command: string, args: string[], cwd: string, timeoutMs: number, signal?: AbortSignal,
  onOutput?: AgentProfile['onOutput'], stdin?: Buffer, env?: AgentProfile['env']) {
  return runAgent({ id: 'fixer', name: 'Tirion', command, args, onOutput, stdin, env,
    captureStderr: stdin === undefined ? false : 'fixer' }, cwd, timeoutMs, signal);
}

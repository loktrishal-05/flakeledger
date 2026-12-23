import { spawn } from 'node:child_process';
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import type { Readable, Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import pkg from '../package.json' with { type: 'json' };
import { killTree } from './kill-tree.ts';
import { scrub } from './ledger.ts';
import { safePath } from './safe-path.ts';
import { safeChildEnv } from './security/env.ts';

type Run = (args: string[], timeoutMs: number) => Promise<{ code: number | null; stdout: string; stderr: string }>;
type Options = { repo: string; input?: Readable; output?: Writable; run?: Run; graceMs?: number; cliPath?: string };
const cli = fileURLToPath(new URL('../bin/flakeledger.ts', import.meta.url));

function repoArgs(repo: string) {
  const canonical = (path: string) => {
    const real = realpathSync.native(path);
    return process.platform === 'win32' ? real.toLowerCase() : real;
  };
  return canonical(repo) === canonical(dirname(dirname(cli))) ? [] : ['--repo', repo];
}

function capture(stream: Readable) {
  const buffer = Buffer.alloc(64 * 1024);
  let size = 0;
  stream.on('data', (chunk: Buffer) => { size += chunk.copy(buffer, size); });
  return () => buffer.toString('utf8', 0, size);
}

function runner(repo: string, active: Set<() => void>, graceMs: number, cliPath: string): Run {
  return (args, timeoutMs) => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [cliPath, ...args], {
      cwd: repo, env: safeChildEnv(), shell: false, detached: process.platform !== 'win32',
      windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    });
    const stdout = capture(child.stdout);
    const stderr = capture(child.stderr);
    let stopping = false;
    function stop() {
      if (stopping) return;
      stopping = true;
      clearTimeout(timer);
      // Windows emulates SIGTERM by killing the parent, losing taskkill's tree.
      if (process.platform === 'win32') return killTree(child, 5000);
      child.kill('SIGTERM'); // Let shift abort runners in their own process groups.
      timer = setTimeout(() => killTree(child, 5000), graceMs);
    }
    let timer = setTimeout(stop, timeoutMs);
    active.add(stop);
    child.once('error', reject);
    child.once('close', code => {
      active.delete(stop);
      clearTimeout(timer);
      resolve({ code: stopping ? null : code, stdout: stdout(), stderr: stderr() });
    });
  });
}

type Field = { type: 'string' | 'boolean' } | { type: 'integer'; minimum: number; maximum: number; default: number };
const runDir = { type: 'string' } as const;
const minutes = { type: 'integer', minimum: 1, maximum: 60, default: 5 } as const;
const maxSeed = { type: 'integer', minimum: 1, maximum: 200, default: 20 } as const;
function tool(name: string, description: string, properties: Record<string, Field> = {}) {
  return { name, description: description + ' Cannot fix, publish, resume, delete or merge.',
    inputSchema: { type: 'object', properties, required: properties.runDir ? ['runDir'] : [], additionalProperties: false } };
}
const tools = [
  tool('flakeledger_doctor', 'Check the local environment.'),
  tool('flakeledger_list_runs', 'List run directories under runs/.'),
  tool('flakeledger_report', 'Read morning-report.md, generating it only if missing.', { runDir }),
  tool('flakeledger_verify_run', 'Verify local run evidence.', { runDir, official: { type: 'boolean' } }),
  tool('flakeledger_hunt', 'Start a Hunter-only run in a new directory without Tirion.', { runDir, minutes, maxSeed }),
];

type Params = Record<string, unknown>;
function object(value: unknown): value is Params {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function valid(schema: typeof tools[number]['inputSchema'], args: Params) {
  return schema.required.every(key => Object.hasOwn(args, key)) && Object.entries(args).every(([key, value]) => {
    if (!Object.hasOwn(schema.properties, key)) return false;
    const field = schema.properties[key]!;
    return field.type === 'integer'
      ? typeof value === 'number' && Number.isInteger(value) && value >= field.minimum && value <= field.maximum
      : typeof value === field.type;
  });
}

function checkedPath(repo: string, path: string) {
  const target = safePath(repo, path);
  let parent = target;
  while (!existsSync(parent) && dirname(parent) !== parent) parent = dirname(parent);
  safePath(realpathSync.native(repo), realpathSync.native(parent));
  return target;
}

function listRuns(repo: string) {
  const root = checkedPath(repo, 'runs');
  if (!existsSync(root)) return '';
  return readdirSync(root, { withFileTypes: true }).filter(entry => entry.isDirectory() &&
    ['manifest.json', 'attempts.jsonl'].some(file => lstatSync(join(root, entry.name, file), { throwIfNoEntry: false })?.isFile()))
    .map(entry => entry.name).sort((a, b) => a.localeCompare(b)).join('\n');
}

function content(text: string, isError = false) {
  return { content: [{ type: 'text', text: scrub(text) }], isError };
}

async function call(repo: string, run: Run, name: string, args: Params) {
  let command = ['doctor'];
  let timeout = 300_000;
  let dir: string | undefined;
  switch (name) {
    case 'flakeledger_list_runs': return content(listRuns(repo));
    case 'flakeledger_doctor': break;
    case 'flakeledger_report':
    case 'flakeledger_verify_run':
      dir = checkedPath(repo, String(args.runDir));
      if (name === 'flakeledger_report') {
        const report = checkedPath(repo, join(dir, 'morning-report.md'));
        if (existsSync(report)) return content(readFileSync(report, 'utf8'));
      }
      command = [name === 'flakeledger_report' ? 'report' : 'verify-run', ...repoArgs(repo), '--run-dir', dir];
      if (args.official) command.push('--official');
      break;
    case 'flakeledger_hunt': {
      dir = checkedPath(repo, String(args.runDir));
      if (existsSync(dir)) return content('Run directory already exists', true);
      const duration = Number(args.minutes ?? minutes.default);
      timeout = duration * 60_000 + 120_000;
      command = ['run', ...repoArgs(repo), '--run-dir', dir, '--minutes', String(duration), '--max-seed', String(args.maxSeed ?? maxSeed.default),
        '--no-fix', '--no-publish'];
      break;
    }
    default: return content('Unknown tool', true);
  }
  const { code, stdout, stderr } = await run(command, timeout);
  const failed = code !== 0;
  const text = [stdout, stderr].filter(Boolean).join('\n') || (failed ? 'Command failed' : 'OK');
  if (name === 'flakeledger_verify_run') return content(`${failed ? 'FAIL' : 'PASS'}\n${text}`, failed);
  if (name === 'flakeledger_report' && !failed) {
    return content(readFileSync(checkedPath(repo, join(dir!, 'morning-report.md')), 'utf8'));
  }
  return content(text, failed);
}

function error(code: number, message: string) {
  return { error: { code, message: scrub(message) } };
}
const invalid = error(-32602, 'Invalid params');

async function dispatch(repo: string, run: Run, method: string, params: unknown = {}) {
  switch (method) {
    case 'initialize': {
      if (!object(params)) return invalid;
      const version = params.protocolVersion;
      if (version !== undefined && typeof version !== 'string') return invalid;
      const protocolVersion = version === '2024-11-05' || version === '2025-03-26' ? version : '2025-06-18';
      return { result: { protocolVersion, capabilities: { tools: {} }, serverInfo: { name: pkg.name, version: pkg.version } } };
    }
    case 'ping': return object(params) ? { result: {} } : invalid;
    case 'tools/list': return object(params) ? { result: { tools } } : invalid;
    case 'tools/call': {
      if (!object(params)) return invalid;
      const entry = tools.find(t => t.name === params.name);
      const { arguments: args = {} } = params;
      if (!entry || !object(args) || !valid(entry.inputSchema, args)) return invalid;
      try {
        return { result: await call(repo, run, entry.name, args) };
      } catch (cause) {
        return { result: content(cause instanceof Error ? cause.message : String(cause), true) };
      }
    }
    default: return error(-32601, 'Method not found');
  }
}

// ponytail: covers one Hunter drain (10 s per test file) plus the report; killTree after that can miss POSIX test process groups.
export async function serveMcp({ repo, input = process.stdin, output = process.stdout, run, graceMs = 30_000, cliPath = cli }: Options) {
  const active = new Set<() => void>();
  const execute = run ?? runner(repo, active, graceMs, cliPath);
  const pending = new Set<Promise<void>>();
  function reply(id: unknown, body: object) {
    const message = JSON.stringify({ jsonrpc: '2.0', id, ...body });
    output.write(message + '\n');
  }
  async function handle(line: string) {
    let request: unknown;
    try { request = JSON.parse(line); }
    catch { return reply(null, error(-32700, 'Parse error')); }
    if (!object(request) || request.jsonrpc !== '2.0' || typeof request.method !== 'string' ||
        (request.id != null && typeof request.id !== 'number' && typeof request.id !== 'string')) {
      return reply(null, error(-32600, 'Invalid request'));
    }
    if (!Object.hasOwn(request, 'id')) return;
    reply(request.id, await dispatch(repo, execute, request.method, request.params));
  }
  const lines = createInterface({ input, crlfDelay: Infinity });
  // Without this a signal would leave a detached hunt running.
  const close = () => lines.close();
  process.on('SIGTERM', close);
  process.on('SIGINT', close);
  try {
    for await (const line of lines) {
      const task = handle(line).finally(() => pending.delete(task));
      pending.add(task);
    }
  } finally {
    for (const stop of active) stop();
    await Promise.all(pending);
    process.off('SIGTERM', close);
    process.off('SIGINT', close);
  }
}

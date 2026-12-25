import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { canonicalDir } from './cleanup.ts';
import { resolveExecutable } from './exec-path.ts';
import { frameworkCommand, type Framework } from './frameworks.ts';
import { safeChildEnv } from './security/env.ts';

export const defaultImage = 'node:24-slim';
/** Container start and stop time, on top of the test's own limit. */
export const sandboxGraceMs = 20_000;

export function checkImage(image: string) {
  if (!/^[a-z0-9][a-z0-9._/:@-]*$/i.test(image) || image.length > 200) throw new RangeError('Invalid sandbox image');
  return image;
}

function docker(args: string[], timeout = 20_000) {
  return spawnSync(resolveExecutable('docker'), args, { env: safeChildEnv(), encoding: 'utf8', timeout, windowsHide: true });
}

/** Refuse to start rather than quietly run untrusted tests on the host. */
export function requireSandbox(image: string) {
  checkImage(image);
  let ready = false;
  try {
    ready = docker(['image', 'inspect', '--format', '{{.Os}}', image]).stdout?.trim() === 'linux';
  } catch { /* Docker is not installed. */ }
  if (!ready) throw new Error(`Sandbox unavailable: start Docker with Linux containers and run "docker pull ${image}"`);
}

/** Dependencies live in the worktree or in the repository above it. A Linux install in
 *  .flakeledger/sandbox/node_modules wins: native packages installed on Windows or macOS cannot run in the container. */
function dependencies(tree: string) {
  const own = existsSync(join(tree, 'node_modules'));
  for (let dir = tree; ; dir = dirname(dir)) {
    const linux = join(dir, '.flakeledger/sandbox/node_modules');
    const from = existsSync(linux) ? linux : join(dir, 'node_modules');
    if (existsSync(from)) return { from, to: own ? '/repo/tree/node_modules' : '/repo/node_modules' };
    if (dir === dirname(dir)) return;
  }
}

export function sandboxCommand(options: { image: string; worktree: string; file: string; seed: number; timeoutMs: number;
  framework: Framework; target: boolean; scratch?: string }) {
  const { image, file, seed, timeoutMs, framework, target, scratch } = options;
  const tree = canonicalDir(options.worktree);
  const modules = dependencies(tree);
  const name = `flakeledger-${randomUUID()}`;
  const mount = (from: string, to: string, mode = ',readonly') => {
    // Docker splits this option on commas and quotes, so such a path could rewrite the mount.
    if (/[,"\r\n]/.test(from)) throw new RangeError('The Docker sandbox cannot mount a path containing a comma or quote');
    return ['--mount', `type=bind,source=${from},target=${to}${mode}`];
  };
  const env: Record<string, string> = { FLAKE_SEED: String(seed), HOME: '/tmp', NO_COLOR: '1', ...(target && { FLAKELEDGER_FILE_MODE: '1' }) };
  let inner = ['node', '--test', '--test-reporter=file:///flakeledger/reporter.ts', `./${file}`];
  if (framework === 'pytest') {
    const run = frameworkCommand(framework, { cwd: tree, file, seed, report: '/out/report' });
    inner = [run.command, ...run.args];
    Object.assign(env, run.env);
  } else if (framework !== 'node') {
    const run = frameworkCommand(framework, { cwd: tree, file, seed, report: '/out/report' });
    const root = resolve(run.args[0]!, framework === 'vitest' ? '../../..' : '../../../..');
    inner = ['node', `${modules?.to ?? '/repo/tree/node_modules'}${run.args[0]!.slice(join(root, 'node_modules').length).replaceAll('\\', '/')}`, ...run.args.slice(1)];
    Object.assign(env, run.env);
  }
  // On Linux, bind mounts keep host ownership, so use the caller's id to read private folders. Never root.
  const user = [process.getuid?.() || 1000, process.getgid?.() || 1000].join(':');
  // Vite writes its bundled config and cache under node_modules. Give it memory there; a mount point must exist first.
  const caches = framework === 'vitest' && modules ? ['.vite-temp', '.vite'] : [];
  for (const cache of caches) mkdirSync(join(modules!.from, cache), { recursive: true });
  const args = ['run', '--rm', '--init', '--name', name, '--pull', 'never', '--network', 'none', '--cap-drop', 'ALL',
    '--security-opt', 'no-new-privileges', '--read-only', '--tmpfs', '/tmp:rw,exec,size=256m', '--user', user,
    '--memory', '1g', '--memory-swap', '1g', '--cpus', '2', '--pids-limit', '256',
    ...mount(tree, '/repo/tree'), ...(modules ? mount(modules.from, modules.to) : []),
    ...caches.flatMap(cache => ['--tmpfs', `${modules!.to}/${cache}:rw,size=64m`]),
    ...mount(resolve(import.meta.dirname, 'reporter.ts'), '/flakeledger/reporter.ts'), ...(scratch ? mount(scratch, '/out', '') : []),
    '--workdir', '/repo/tree', ...Object.entries(env).flatMap(([key, value]) => ['--env', `${key}=${value}`]), image,
    // Bounds the container even if FlakeLedger itself is killed.
    'timeout', '--signal=KILL', String(Math.max(1, Math.ceil(timeoutMs / 1000))), ...inner];
  return { args, stop: () => { try { docker(['kill', name], 10_000); } catch { /* The inner timeout still applies. */ } } };
}

import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, statfsSync, unlinkSync, writeFileSync } from 'node:fs';
import { freemem } from 'node:os';
import { resolve } from 'node:path';
import { killTree } from './kill-tree.ts';
import { nodeScript, resolveExecutable } from './exec-path.ts';
import { environmentSecrets, scrub } from './ledger.ts';
import { safePath } from './safe-path.ts';

// Only status and the presence of porcelain output matter. Never echo auth output.
export function probe(name: string, args: string[], env = process.env) {
  const child = spawn(resolveExecutable(name), args, {
    stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true, detached: process.platform !== 'win32',
    env,
  });
  return new Promise<boolean>((accept, reject) => {
    let output = false;
    child.stdout.on('data', () => { output = true; });
    const timer = setTimeout(() => {
      killTree(child, 2000);
      reject(new Error('Timed out'));
    }, 10_000);
    child.once('error', reject);
    child.once('close', code => {
      clearTimeout(timer);
      if (code === 0) accept(output);
      else reject(new Error('Command failed'));
    });
  });
}

function writable(cwd: string) {
  const dir = safePath(cwd, 'runs');
  mkdirSync(dir, { recursive: true });
  const file = safePath(dir, `.doctor-${randomUUID()}`);
  writeFileSync(file, '', { flag: 'wx' });
  unlinkSync(file);
  return true;
}

const defaults = {
  env: process.env, cwd: process.cwd(),
  probe, writable, scrub, memory: freemem, node: process.versions.node,
  disk() {
    const { bavail, bsize } = statfsSync('.');
    return bavail * bsize;
  },
  omega(): string {
    const pkg = JSON.parse(readFileSync(new URL('../node_modules/@future-agi/omega-core/package.json', import.meta.url), 'utf8'));
    return pkg.version;
  },
  async fixture() { return (await import('./manifest.ts')).loadManifest().length > 0; },
  async sonar() { return (await import('./sonar.ts')).gateStatus({ publicOnly: true }); },
};

export async function doctor(overrides: Partial<typeof defaults> = {}) {
  const deps = { ...defaults, ...overrides };
  const { env, cwd } = deps;
  const nonInteractive = { ...env, GH_PROMPT_DISABLED: '1', GIT_TERMINAL_PROMPT: '0' };
  const lines: string[] = [];
  async function check(label: string, run: () => boolean | string | Promise<boolean | string>, optional = false) {
    let detail;
    try { detail = await run(); } catch { detail = false; }
    const status = detail ? 'PASS' : optional ? 'WARN' : 'FAIL';
    lines.push(`${status} ${label}${typeof detail === 'string' ? `: ${detail}` : ''}`);
  }
  const [major = 0, minor = 0] = deps.node.split('.').map(Number);
  await check('Node >= 22.18', () => major > 22 || (major === 22 && minor >= 18));
  let dirty: boolean | undefined;
  await check('git available in repository', async () => {
    dirty = await deps.probe('git', ['status', '--porcelain'], nonInteractive);
    return true;
  });
  await check('Clean working tree', () => dirty === false, true);
  await check('Tirion --version (check FLAKELEDGER_TIRION or PATH)', async () => {
    const { environment } = await import('./omega/tirion.ts');
    const cmd = (env.FLAKELEDGER_TIRION ?? 'tirion').trim();
    const script = nodeScript(cmd);
    await deps.probe(script ? process.execPath : cmd, script ? [resolve(cwd, script), '--version'] : ['--version'], environment(env));
    return true;
  }, true); // Only fixing needs Tirion.
  await check('Optional publishing: gh auth status', async () => {
    await deps.probe('gh', ['auth', 'status'], nonInteractive);
    return true;
  }, true);
  await check('@future-agi/omega-core installed', () => {
    const version = deps.omega();
    return typeof version === 'string' && /^\d+\.\d+\.\d+$/.test(version) && version;
  });
  await check('Valid fixture/MANIFEST.json', deps.fixture);
  await check('Free disk > 1 GiB', () => deps.disk() > 2 ** 30, true);
  await check('Free memory > 1.5 GiB', () => deps.memory() > 1.5 * 2 ** 30, true);
  await check('Writable runs/', () => deps.writable(cwd));
  await check('Secret redaction', () => {
    const sample = 'ghp_' + randomUUID();
    const secrets = environmentSecrets(env).filter(Boolean);
    return [sample, ...secrets].every(value => deps.scrub(value, secrets) === '[REDACTED]');
  });
  await check('Public SonarQube project reachable', async () => await deps.sonar() !== 'unknown', true);
  return { lines, ok: !lines.some(line => line.startsWith('FAIL')) };
}

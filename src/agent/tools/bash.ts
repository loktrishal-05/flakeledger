import { safeChildEnv } from '../../security/env.ts';
import { isSensitivePath, protectedMessage } from '../sensitive.ts';
import { spawn, spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { resolveExecutable } from '../../exec-path.ts';
import { killTree } from '../../kill-tree.ts';
import { environmentSecrets, scrub } from '../../ledger.ts';
import { inputs, positive, text } from './input.ts';
import type { Tool, ToolContext, ToolResult } from './types.ts';
import { capOutput } from './util.ts';

type Input = { command: string; timeoutMs?: number; description?: string };

function available(name: string) {
  try { return resolveExecutable(name); } catch { return undefined; }
}

const usable = new Map<string, boolean>();

// Git Bash can be installed but unable to initialize its MSYS runtime. Probe
// before dispatch, never retry a user command that may already have run.
function usableBash(file: string) {
  if (!usable.has(file)) {
    const probe = spawnSync(file, ['--noprofile', '--norc', '-c', 'exit 0'], {
      windowsHide: true, timeout: 3000, stdio: 'ignore', env: safeChildEnv(),
    });
    usable.set(file, probe.status === 0);
  }
  return usable.get(file);
}

function shell(command: string) {
  if (process.platform !== 'win32') {
    return { file: available('bash') ?? resolveExecutable('sh'), args: ['-c', command] };
  }
  const git = available('git.exe');
  const dir = git && dirname(git);
  const bash = (dir && (available(join(dir, '..', 'bin', 'bash.exe'))
    ?? available(join(dir, '..', '..', 'bin', 'bash.exe')))) ?? available('bash.exe');
  if (bash && !bash.toLowerCase().includes('\\system32\\') && usableBash(bash)) return { file: bash, args: ['-c', command] };
  return { file: resolveExecutable('cmd.exe'), args: ['/d', '/s', '/c', `"${command}"`], windowsVerbatimArguments: true };
}

function safeEnd(value: string, secrets: string[]) {
  let end = value.length;
  for (const secret of secrets) {
    for (let n = Math.min(value.length, secret.length - 1); n > 0; n--) {
      if (value.endsWith(secret.slice(0, n))) {
        end = Math.min(end, value.length - n);
        break;
      }
    }
  }
  return end;
}

function capture(ctx: ToolContext) {
  const secrets = environmentSecrets(ctx.env);
  for (const [key, value] of Object.entries(ctx.env ?? process.env)) {
    if (value && /^(TOKEN|KEY|SECRET)$|PASSWORD|PASSWD|CREDENTIAL/i.test(key)) secrets.push(value);
  }
  let data = '', clipped = false;
  function emit(chunk: string) {
    if (!chunk) return;
    const clean = scrub(chunk, secrets);
    ctx.progress?.(clean);
    if (data.length + clean.length > 50001) clipped = true;
    data += clean.slice(0, 50001 - data.length);
  }
  // Keep possible secret prefixes private until the next chunk on this stream.
  function stream() {
    let pending = '';
    return (chunk?: string) => {
      const value = scrub(pending + (chunk ?? ''), secrets);
      const end = chunk ? safeEnd(value, secrets) : value.length;
      pending = value.slice(end);
      emit(value.slice(0, end));
    };
  }
  return { stream, result(stdoutOnly: boolean) {
    const capped = capOutput(scrub(data, secrets), stdoutOnly ? { maxLines: Infinity } : {});
    return { text: capped.text, truncated: clipped || capped.truncated };
  } };
}

function run({ command, timeoutMs = 120000 }: Input, ctx: ToolContext, stdoutOnly = false): Promise<ToolResult> {
  ctx.signal.throwIfAborted();
  const words = command.split(/[\s"'<>|;&=()]+/).filter(Boolean);
  const unfilteredDiff = words.some(word => /^git(?:\.exe)?$/i.test(word))
    && words.some(word => ['diff', 'show', 'diff-tree'].includes(word));
  if (unfilteredDiff || words.some(word => isSensitivePath(word, ctx.cwd))) {
    return Promise.resolve({ ok: false, output: protectedMessage });
  }
  const start = performance.now();
  const { file, args, ...options } = shell(command);
  const listing = ['ls', 'dir', 'find'].includes(words[0]?.toLowerCase() ?? '');
  const output = capture(listing ? { ...ctx, progress: undefined } : ctx);
  const child = spawn(file, args, {
    ...options, cwd: ctx.cwd, env: safeChildEnv(ctx.env), windowsHide: true,
    detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'],
  });
  return new Promise((resolve, reject) => {
    let timedOut = false, aborted = false;
    function stop(timeout: boolean) {
      if (timedOut || aborted) return;
      timedOut = timeout;
      aborted = !timeout;
      killTree(child, 5000);
    }
    const abort = () => stop(false);
    const timer = setTimeout(() => stop(true), timeoutMs);
    ctx.signal.addEventListener('abort', abort, { once: true });
    if (stdoutOnly) child.stderr.resume();
    for (const pipe of stdoutOnly ? [child.stdout] : [child.stdout, child.stderr]) {
      const receive = output.stream();
      pipe.setEncoding('utf8').on('data', receive).once('end', () => receive());
    }
    child.once('error', reject);
    child.once('close', code => {
      clearTimeout(timer);
      ctx.signal.removeEventListener('abort', abort);
      const exitCode = timedOut || aborted ? -1 : code ?? -1;
      const capped = output.result(stdoutOnly);
      if (listing) {
        capped.text = capped.text.split('\n').map(line => {
          const name = line.trim().split(/\s+/).at(-1);
          try {
            return name && isSensitivePath(name, ctx.cwd) ? line + ' [protected]' : line;
          } catch {
            return protectedMessage;
          }
        }).join('\n');
        ctx.progress?.(capped.text);
      }
      let status = `exit code ${exitCode}`;
      if (timedOut) status += ` (timed out after ${timeoutMs / 1000}s)`;
      if (aborted) status += ' (aborted)';
      resolve({ ok: exitCode === 0, output: stdoutOnly ? capped.text : `${capped.text}\n${status}`, truncated: capped.truncated,
        meta: { exitCode, timedOut, durationMs: performance.now() - start } });
    });
  });
}

export async function commandOutput(command: string, cwd: string) {
  const result = await run({ command, timeoutMs: 10000 }, {
    cwd, signal: new AbortController().signal, sessionId: '', readFiles: new Map<string, string>(),
  }, true);
  return result.ok ? result.output : `[command failed: exit ${result.meta?.exitCode}]`;
}

export const bash: Tool<Input> = {
  name: 'bash', kind: 'execute', description: 'Run a shell command in the project directory.',
  ...inputs<Input>({ command: text, timeoutMs: { ...positive(120000), maximum: 600000 }, description: text }, ['command']),
  target: input => input.command,
  title: input => input.description ?? input.command,
  execute: run,
};

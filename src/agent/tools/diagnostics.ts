import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { killTree } from '../../kill-tree.ts';
import { environmentSecrets, scrub } from '../../ledger.ts';
import { safeChildEnv } from '../../security/env.ts';
import { inputs, positive } from './input.ts';
import type { Tool, ToolContext, ToolResult } from './types.ts';

type Input = { timeoutMs?: number };

export function parseDiagnostics(source: string) {
  const items: string[] = [];
  for (const line of source.split('\n')) {
    const marker = line.indexOf('): error TS');
    if (marker < 0) continue;
    const open = line.lastIndexOf('(', marker);
    if (open < 0) continue;
    const [row, column] = line.slice(open + 1, marker).split(',');
    if (!row || !column || !Number.isSafeInteger(Number(row)) || !Number.isSafeInteger(Number(column))) continue;
    items.push(`${line.slice(0, open)}:${row}:${line.slice(marker + 3).trim()}`);
    if (items.length === 50) break;
  }
  return items;
}

async function run({ timeoutMs = 30_000 }: Input, ctx: ToolContext): Promise<ToolResult> {
  if (ctx.inspectionOnly) return { ok: true, output: 'Diagnostics skipped: workspace is inspection-only.' };
  let compiler: string;
  try {
    compiler = fileURLToPath(new URL('bin/tsc', import.meta.resolve('typescript/package.json')));
  } catch {
    return { ok: true, output: 'Diagnostics skipped: FlakeLedger’s TypeScript compiler is missing.' };
  }
  const args = [compiler, '--noEmit', '--pretty', 'false', '--incremental', 'false'];
  ctx.signal.throwIfAborted();
  const child = spawn(process.execPath, args, { cwd: ctx.cwd, env: safeChildEnv(ctx.env), windowsHide: true,
    detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'] });
  return new Promise(resolve => {
    let text = '', stopped = '', clipped = false;
    const stop = (reason: string) => {
      if (stopped) return;
      stopped = reason;
      killTree(child, 5000);
    };
    const abort = () => stop('aborted');
    const timer = setTimeout(() => stop('timed out'), timeoutMs);
    ctx.signal.addEventListener('abort', abort, { once: true });
    for (const stream of [child.stdout, child.stderr]) stream.setEncoding('utf8').on('data', (data: string) => {
      clipped ||= text.length + data.length > 100_000;
      text += data.slice(0, 100_000 - text.length);
    });
    child.once('error', () => { stopped = 'could not start'; });
    child.once('close', code => {
      clearTimeout(timer);
      ctx.signal.removeEventListener('abort', abort);
      const clean = scrub(text, environmentSecrets(ctx.env).concat(environmentSecrets()));
      const items = parseDiagnostics(clean);
      const status = stopped || (code === 0 ? 'passed' : `exit code ${code}`);
      const output = items.length ? items.join('\n') : clean.slice(0, 4000).trim();
      resolve({ ok: true, output: `TypeScript diagnostics: ${status}\n${output}`.trim(), truncated: clipped || items.length === 50 });
    });
  });
}

export const diagnostics: Tool<Input> = {
  name: 'diagnostics', kind: 'execute', description: 'Check TypeScript diagnostics with FlakeLedger’s compiler and no JavaScript emit.',
  ...inputs<Input>({ timeoutMs: { ...positive(30_000), maximum: 120_000 } }),
  target: () => '.', title: () => 'Run TypeScript compiler in the workspace (no emit)', execute: run,
};

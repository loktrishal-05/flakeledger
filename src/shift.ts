import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { appendLine, runKey, scrub } from './ledger.ts';
import { loadManifest } from './manifest.ts';
import { buildReport } from './report.ts';
import { ist, readAttempts } from './run-data.ts';
import { runFile } from './runner.ts';

interface Config {
  minutes: number;
  maxSeed?: number;
  heartbeatSec: number;
}

export function readManifest(runDir: string): { runId: string; commit: string; config: Config } {
  return JSON.parse(readFileSync(join(runDir, 'manifest.json'), 'utf8'));
}

export async function runShift({ runDir, minutes, maxSeed, heartbeatSec, now = Date.now }:
  Config & { runDir: string; now?: () => number }) {
  if (!runDir || !Number.isFinite(minutes * 60_000) || minutes <= 0 ||
      !Number.isFinite(heartbeatSec) || heartbeatSec * 1000 < 1 || heartbeatSec * 1000 > 2 ** 31 - 1 ||
      (maxSeed !== undefined && (!Number.isSafeInteger(maxSeed) || maxSeed < 1))) {
    throw new RangeError('Invalid shift configuration');
  }
  const { stdout } = await promisify(execFile)('git', ['rev-parse', 'HEAD'], { cwd: import.meta.dirname });
  const commit = stdout.trim();
  const path = join(runDir, 'manifest.json');
  const previous = existsSync(path) ? readManifest(runDir) : undefined;
  if (previous && previous.commit !== commit) throw new Error('Commit changed; start a new run directory');
  const runId = previous?.runId ?? scrub(basename(resolve(runDir)), []);
  const config = { minutes, maxSeed, heartbeatSec, timeoutMs: 10_000 };
  const files = Map.groupBy(loadManifest(), entry => entry.testId.split('#')[0]!);
  // A seeded file has one observed position per test. Index recorded results rather
  // than guessing that position from the manifest before launching the runner.
  const completed = new Map<number, Set<string>>();
  for (const row of readAttempts(runDir)) {
    if (row.commit !== commit) throw new Error('Attempt commit differs from HEAD');
    const ids = completed.get(row.seed) ?? new Set<string>();
    ids.add(row.testId);
    completed.set(row.seed, ids);
  }
  const start = now();
  const startUtc = new Date(start).toISOString();
  if (!previous) {
    mkdirSync(runDir, { recursive: true });
    const configHash = createHash('sha256').update(JSON.stringify(config)).digest('hex');
    writeFileSync(path, JSON.stringify({ runId, startUtc, startIst: ist(startUtc), commit,
      node: process.version, platform: process.platform, config, configHash }, null, 2) + '\n',
    { flag: 'wx', flush: true });
  }
  function event(action: string, fields = {}, ts = new Date(now()).toISOString()) {
    appendLine(join(runDir, 'events.jsonl'), { ts, runId, role: 'hunter', action, ...fields });
  }
  event(previous ? 'resumed' : 'shift_started', { config }, startUtc);
  let stopped = false;
  const stop = () => { stopped = true; };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  const timer = setInterval(() => event('heartbeat'), heartbeatSec * 1000);
  try {
    seeds: for (let seed = 1; seed <= (maxSeed ?? Infinity); seed++) {
      const done = completed.get(seed);
      for (const [file, entries] of files) {
        if (stopped || now() - start >= minutes * 60_000) break seeds;
        if (entries.every(entry => done?.has(entry.testId))) continue;
        const results = await runFile({ file, seed, timeoutMs: config.timeoutMs });
        for (const result of results) {
          // A crash may have persisted only part of a multi-test file.
          if (done?.has(result.testId)) continue;
          const key = runKey(commit, result.testId, seed, result.order);
          const logHash = createHash('sha256').update(result.outputTail).digest('hex');
          appendLine(join(runDir, 'attempts.jsonl'), { ...result, commit, runKey: key, logHash });
          event('attempt_done', { runKey: key, outcome: result.outcome });
        }
      }
    }
    event(stopped ? 'shift_stopped' : 'shift_finished');
  } finally {
    clearInterval(timer);
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
  }
  return buildReport(runDir);
}

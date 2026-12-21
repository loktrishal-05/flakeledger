import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { classify } from '../src/classify.ts';
import { git, proposeFix, scratch, type FixEvidence, type FixTask } from '../src/fixer.ts';
import { cleanupArenaWorktree as cleanupWorktree } from './arena-cleanup.ts';
import { appendLine, loadLines, recoverLedger, verifyChain, type LedgerRecord } from '../src/ledger.ts';
import { acquireLock } from '../src/run-lock.ts';
import { metrics, retry, schedule, targets, total, validate } from './arena-protocol.ts';
import { rejection, repairTask, retryEvidence, retryableExit } from '../src/omega/fix-batch.ts';
import { runFile } from '../src/runner.ts';
import { verify } from '../src/verifier.ts';
import { agents, prepare, preflight, type Agent } from './arena-agents.ts';

const ledger = (out: string) => join(out, 'results.jsonl');
const hash = (s: string) => createHash('sha256').update(s).digest('hex');
type Worker = Awaited<ReturnType<typeof prepare>>;
type Cell = { agent: Agent; arm: 'bare' | 'flakeledger'; testId: string; baseCommit: string };
type Options = { repoDir: string; out: string; timeoutSec: number; selected: Agent[]; allowDirty?: boolean;
  runner?: typeof runFile; configure?: typeof prepare };

async function baseline(options: Options, task: FixTask, records: LedgerRecord[]): Promise<FixEvidence> {
  const { out, repoDir, runner = runFile } = options;
  const { testId, baseCommit, file } = task;
  const tree = scratch(repoDir, testId, 0, out);
  const rows = records.filter(r => r.action === 'sample' && r.testId === testId);
  if (rows.length < 50) {
    await cleanupWorktree(repoDir, tree);
    try {
      await git(repoDir, 'worktree', 'add', '--detach', tree.worktree, baseCommit);
      for (let seed = 1; seed <= 50; seed++) {
        if (rows.some(r => r.seed === seed)) continue;
        const results = await runner({ file, seed, timeoutMs: 10000, worktree: tree.worktree });
        const row = results.find(r => r.testId === testId && r.seed === seed);
        if (!row) throw new Error(`Missing ${testId} seed ${seed}`);
        rows.push(appendLine(ledger(out), { action: 'sample', baseCommit, testId, seed, outcome: row.outcome, outputTail: row.outputTail }));
      }
    } finally { await cleanupWorktree(repoDir, tree); }
  }
  const [group] = classify(rows.map(r => ({ testId, commit: baseCommit, seed: Number(r.seed),
    outcome: r.outcome === 'pass' || r.outcome === 'fail' ? r.outcome : 'error' })));
  if (group?.verdict !== 'intermittent' || group.error || rows.length !== 50 || rows.some((r, i) => r.seed !== i + 1)) throw new Error(`Invalid baseline: ${testId}`);
  return { passingSeeds: group.passingSeeds, failingSeeds: rows.filter(r => r.outcome === 'fail')
    .map(r => ({ seed: Number(r.seed), outputTail: String(r.outputTail) })) };
}

async function attemptFix(options: Options, task: FixTask, evidence: FixEvidence, worker: Worker, attempt: number) {
  const { repoDir, out: runId, timeoutSec } = options;
  let promptHash: string | null = null, response: Awaited<ReturnType<Worker['invoke']>> | undefined;
  let started = 0;
  const details = () => ({ attempt, promptHash, exitCode: response?.exitCode ?? null, outcome: response?.outcome ?? null,
    effectiveModel: response?.effectiveModel ?? null, workerMs: response?.workerMs ?? null,
    inputTokens: response?.inputTokens ?? null, outputTokens: response?.outputTokens ?? null,
    costUsd: response?.costUsd ?? null, subscription_covered: response?.subscription_covered ?? null,
    claimedFixed: response?.exitCode === 0 && response.outcome === 'completed',
    verifyMs: started ? Date.now() - started : 0 });
  const empty = { rulesHit: [] as string[], missProbability: null, replayTail: '', guardVerdict: null, replayVerdict: null };
  try {
    const fixAttempt = await proposeFix({ repoDir, runId, task, attempt, evidence, timeoutSec, cleanup: cleanupWorktree,
      async invoke(_, file, tree) {
        const prompt = readFileSync(file, 'utf8');
        promptHash = hash(prompt);
        response = await worker.invoke(prompt, file, tree, timeoutSec);
        return response;
      } });
    const { status, diffHash, changedFiles, exitCode } = fixAttempt;
    const info = { ...empty, ...details(), status, diffHash, changedFiles };
    if (!fixAttempt.diff) return { ...info, verdict: status === 'timeout' ? 'TIMEOUT' : status === 'failed' ? 'ERROR' : 'NO_CHANGE',
      replayTail: retryableExit(status, exitCode) ? retryEvidence(fixAttempt) : '' };
    started = Date.now();
    const rulesHit = rejection(fixAttempt);
    if (rulesHit.length) return { ...info, ...details(), verdict: 'REJECTED_BY_GUARD', guardVerdict: 'rejected', rulesHit };
    const seeds = { passingSeeds: evidence.passingSeeds, failingSeeds: evidence.failingSeeds.map(f => f.seed), maxSeed: 50, freshCount: 20 };
    const result = await verify({ repoDir, task, fixAttempt, seeds, runId, runner: options.runner });
    const failed = result.evidence.replay.at(-1);
    const rejected = result.verdict === 'REJECTED_BY_GUARD';
    return { ...info, ...details(), replayVerdict: rejected ? null : result.verdict, guardVerdict: rejected ? 'rejected' : 'passed',
      verdict: ['STALE', 'VERIFY_INTERRUPTED'].includes(result.verdict) ? 'ERROR' : result.verdict,
      rulesHit: result.change?.guards.rulesHit ?? [], missProbability: result.evidence.missProbability,
      replayTail: result.verdict === 'REPLAY_FAILED' ? `Seed ${failed?.seed}: ${failed?.outputTail}` : '' };
  } catch { return { ...empty, ...details(), verdict: 'ERROR' }; }
}

async function play(options: Options, cell: Cell, evidence: FixEvidence, worker: Worker, check: () => Promise<void>) {
  const task = repairTask(cell.testId, cell.baseCommit);
  const history: LedgerRecord[] = [];
  let previous: FixEvidence['previous'];
  for (let attempt = 1; attempt <= (cell.arm === 'bare' ? 1 : 3); attempt++) {
    await check();
    const row = await attemptFix(options, task, { ...evidence, previous }, worker, attempt);
    history.push(appendLine(ledger(options.out), { action: 'attempt', ...cell, version: worker.version, ...row,
      replayTail: row.verdict === 'REPLAY_FAILED' ? row.replayTail : undefined }));
    if (!retry(history)) break;
    previous = row.rulesHit.length ? { guardRule: row.rulesHit[0]! } : { replayTail: row.replayTail };
  }
  return metrics(history);
}

export function report(out: string) {
  const { records, droppedTail } = loadLines(ledger(out));
  if (droppedTail || !records.length || !verifyChain(records).ok) throw new Error('Missing or invalid arena chain');
  validate(records, true);
  const cells = records.filter(r => r.action === 'cell_finished');
  const names = records[0]?.selected as Agent[];
  const count = (rows: LedgerRecord[], arm: string, key = 'verifiedFixed') => rows.filter(r => r.arm === arm && r[key]).length;
  const lines = ['# FlakeLedger Arena', '',
    '| Agent | Bare claimed | Bare verified | False claims | FlakeLedger verified | Attempts | Guard rejections | Input / output tokens | USD / verified fix |',
    '|---|---:|---:|---:|---:|---:|---:|---:|---:|'];
  for (const agent of names) {
    const rows = cells.filter(r => r.agent === agent);
    const fl = rows.filter(r => r.arm === 'flakeledger');
    const bare = count(rows, 'bare'), verified = count(fl, 'flakeledger');
    const cost = total(rows, 'costUsd');
    const tokens = `${total(rows, 'inputTokens') ?? '—'} / ${total(rows, 'outputTokens') ?? '—'}`;
    lines.push(`| ${agent} | ${count(rows, 'bare', 'claimedFixed')} | ${bare} | ${count(rows, 'bare', 'falseClaim')} | ${verified} | ` +
      `${total(fl, 'attempts') ?? '—'} | ${total(fl, 'guardRejections') ?? '—'} | ${tokens} | ` +
      `${cost === null || !bare && !verified ? '—' : (cost / (bare + verified)).toFixed(6)} |`);
  }
  const n = names.length * 4;
  lines.push('', `FlakeLedger caught ${count(cells, 'bare', 'falseClaim')} false 'fixed' claims; verified fixes ` +
    `${count(cells, 'bare')}/${n} bare vs ${count(cells, 'flakeledger')}/${n} with FlakeLedger`, '',
    `4 synthetic flaky tests x ${names.length} agents x 2 arms, one run each; not a general coding benchmark.`, '',
    'False claims are bare claims rejected by independent judgment. Attempts and guard rejections cover the FlakeLedger arm.',
    'Tokens and cost per verified fix combine both arms; — means unavailable. Claude and OpenCode lack shell and web tools.',
    `Finished cells: ${cells.length}/${2 * n}. ` +
    `Unavailable: ${cells.filter(r => r.verdict === 'agent_unavailable').length}; interrupted: ${cells.filter(r => r.verdict === 'interrupted').length}.`, '');
  writeFileSync(join(out, 'results.json'), JSON.stringify(records, null, 2) + '\n');
  writeFileSync(join(out, 'summary.md'), lines.join('\n'));
}

async function locked<T>(out: string, run: () => T) {
  const lock = await acquireLock(out, { resume: false, recoverExpired: false });
  try { return await run(); } finally { lock.release(); }
}

export async function arena(options: Options) {
  return locked(options.out, () => runArena(options));
}

async function runArena(options: Options) {
  const { repoDir, out, selected, timeoutSec } = options;
  if (!Number.isInteger(timeoutSec) || timeoutSec < 1 || timeoutSec > 2147482 || !selected.length ||
      new Set(selected).size !== selected.length || selected.some(a => !agents.includes(a))) throw new Error('Invalid agents or timeout');
  const baseCommit = (await git(repoDir, 'rev-parse', 'HEAD')).trim();
  const file = ledger(out);
  const outputs = ['results.jsonl', 'summary.md', 'results.json', '.lock', '.lock.recover'].map(name => relative(repoDir, join(out, name)).split(sep).join('/'));
  async function check() {
    if ((await git(repoDir, 'rev-parse', 'HEAD')).trim() !== baseCommit) throw new Error('Arena HEAD moved');
    if (options.allowDirty) return;
    const status = await git(repoDir, 'status', '--porcelain', '-z', '-uall');
    if (status.split('\0').some(line => line && !(line.startsWith('?? ') && outputs.includes(line.slice(3))))) {
      throw new Error('Arena requires a clean checkout or --allow-dirty');
    }
  }
  await check();
  const { records } = recoverLedger(file);
  const config = { action: 'protocol', baseCommit, selected, timeoutSec };
  if (!records.length) appendLine(file, config);
  else if (records.some(r => r.baseCommit !== baseCommit) || records[0]?.timeoutSec !== timeoutSec ||
      JSON.stringify(records[0]?.selected) !== JSON.stringify(selected)) throw new Error('Arena protocol changed; choose a new --out');
  if (records.length) validate(records, false);
  const cases = new Map<string, FixEvidence>();
  for (const { testId } of targets) cases.set(testId, await baseline(options, repairTask(testId, baseCommit), records));
  const workers = new Map<Agent, Worker>();
  const versions = new Map<Agent, string | null>();
  const configure = options.configure ?? prepare;
  for (const agent of selected) {
    const saved = records.find(r => r.action === 'availability' && r.agent === agent);
    if (saved) { versions.set(agent, saved.version as string | null); continue; }
    await check();
    try { workers.set(agent, await configure(agent, repoDir)); } catch { /* unavailable for both arms */ }
    const version = workers.get(agent)?.version ?? null;
    versions.set(agent, version);
    appendLine(file, { action: 'availability', agent, baseCommit, version });
  }
  for (const cell of schedule(selected, baseCommit)) {
    const { agent, arm, testId } = cell;
    const past = records.filter(r => r.testId === testId && r.agent === agent && r.arm === arm);
    if (past.some(r => r.action === 'cell_finished')) continue;
    const version = versions.get(agent);
    const finish = { action: 'cell_finished', ...cell, version };
    if (past.some(r => r.action === 'cell_started')) {
      for (let n = 1; n <= 3; n++) await cleanupWorktree(repoDir, scratch(repoDir, testId, n, out));
      appendLine(file, { ...finish, ...metrics(past.filter(r => r.action === 'attempt'), true) });
      continue;
    }
    await check();
    if (version && !workers.has(agent)) workers.set(agent, await configure(agent, repoDir, agent, version));
    const worker = workers.get(agent);
    appendLine(file, { action: 'cell_started', ...cell });
    const result = worker ? await play(options, cell, cases.get(testId)!, worker, check) : metrics([]);
    appendLine(file, { ...finish, ...result });
    await check();
  }
  report(out);
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { preflight: { type: 'boolean' }, out: { type: 'string' }, agents: { type: 'string' },
    'timeout-sec': { type: 'string' }, 'summary-only': { type: 'boolean' }, 'allow-dirty': { type: 'boolean' } } });
  const out = resolve(values.out ?? `runs/arena-${new Date().toISOString().slice(0, 10)}`);
  const selected = (values.agents ?? agents.join(',')).split(',') as Agent[];
  if (new Set(selected).size !== selected.length || selected.some(a => !agents.includes(a))) throw new Error('Invalid agents');
  if (values.preflight) await preflight(selected);
  else if (values['summary-only']) await locked(out, () => report(out));
  else await arena({ repoDir: process.cwd(), out, selected,
    timeoutSec: Number(values['timeout-sec'] ?? 300), allowDirty: values['allow-dirty'] });
}

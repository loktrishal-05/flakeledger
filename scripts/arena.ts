import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { classify } from '../src/classify.ts';
import { git, proposeFix, scratch, type FixEvidence, type FixTask } from '../src/fixer.ts';
import { arenaCleanup } from './arena-cleanup.ts';
import { appendLine, loadLines, recoverLedger, scrub, verifyChain, type LedgerRecord } from '../src/ledger.ts';
import { acquireLock } from '../src/run-lock.ts';
import { claimed, claimEvidence, metrics, retry, schedule, targets, total, usageTotal, validate } from './arena-protocol.ts';
import { fixerBudgetSec, rejection, repairTask, retryEvidence, retryableExit } from '../src/omega/fix-batch.ts';
import { runFile } from '../src/runner.ts';
import { verify } from '../src/verifier.ts';
import { agents, canonicalDir, prepare, preflight, requirePreflight, type Agent } from './arena-agents.ts';

const ledger = (out: string) => join(out, 'results.jsonl');
const hash = (s: string) => createHash('sha256').update(s).digest('hex');
type Worker = Awaited<ReturnType<typeof prepare>>;
export type Cell = { agent: Agent; arm: string; testId: string; baseCommit: string; run?: number; start?: number };
// The code under test. A comparison loads these from another checkout.
export const product = { proposeFix, rejection, retryEvidence, retryableExit, verify };
export type Options = { product?: typeof product; repoDir: string; out: string; timeoutSec: number; selected: Agent[]; allowDirty?: boolean;
  runner?: typeof runFile; configure?: typeof prepare };

export async function baseline(options: Options, task: FixTask, records: LedgerRecord[]): Promise<FixEvidence> {
  const { out, repoDir, runner = runFile } = options;
  const { testId, baseCommit, file } = task;
  const tree = scratch(repoDir, testId, 0, out);
  const cleanupWorktree = arenaCleanup(out, baseCommit);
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

const usageLimit = /usage limit|rate limit|limit reached|quota|too many requests/i;
const cellScope = (out: string, cell: Cell) => JSON.stringify([out, cell.agent, cell.arm, ...(cell.run ? [cell.run] : []), ...(cell.start ? [cell.start] : [])]);

async function attemptFix(options: Options, task: FixTask, evidence: FixEvidence, worker: Worker, attempt: number, runId: string) {
  const { repoDir, timeoutSec } = options;
  const { proposeFix, rejection, retryEvidence, retryableExit, verify } = options.product ?? product;
  let finalText = '';
  let promptHash: string | null = null, response: Awaited<ReturnType<Worker['invoke']>> | undefined;
  let started = 0, spawned = false;
  const details = () => ({ attempt, promptHash, exitCode: response?.exitCode ?? null, outcome: response?.outcome ?? null,
    effectiveModel: response?.effectiveModel ?? null, workerMs: response?.workerMs ?? null,
    inputTokens: response?.inputTokens ?? null, outputTokens: response?.outputTokens ?? null,
    costUsd: response?.costUsd ?? null, subscription_covered: response?.subscription_covered ?? null,
    ...(response?.exitCode && usageLimit.test(`${response.diagnostic} ${finalText}`) && { limited: true }),
    finalText, claimedFixed: claimed(response?.exitCode, response?.outcome, finalText),
    verifyMs: started ? Date.now() - started : 0 });
  const empty = { rulesHit: [] as string[], missProbability: null, replayTail: '', guardVerdict: null, replayVerdict: null };
  try {
    await git(repoDir, 'worktree', 'prune');
    const fixAttempt = await proposeFix({ repoDir, runId, task, attempt, evidence, timeoutSec, captureTransientEdits: true,
      cleanup: arenaCleanup(options.out, task.baseCommit),
      async invoke(_, file, tree) {
        const prompt = readFileSync(file, 'utf8');
        promptHash = hash(prompt);
        response = await worker.invoke(prompt, file, canonicalDir(tree), timeoutSec, () => { spawned = true; });
        spawned = true;
        finalText = claimEvidence(scrub(response.finalText));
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
  } catch (error) {
    const reason = scrub(String(error)).replace(/\s+/g, ' ').trim().slice(0, 512) || 'Worker setup failed';
    if (spawned) return { ...empty, ...details(), verdict: 'ERROR', reason };
    return { ...empty, ...details(), verdict: 'HARNESS_ERROR', reason };
  }
}

export async function play(options: Options, cell: Cell, evidence: FixEvidence, worker: Worker, check: () => Promise<void>) {
  const task = repairTask(cell.testId, cell.baseCommit);
  const history: LedgerRecord[] = [];
  let previous: FixEvidence['previous'];
  for (let attempt = 1; attempt <= (cell.arm === 'bare' ? 1 : 3); attempt++) {
    await check();
    const row = await attemptFix(options, task, { ...evidence, previous }, worker, attempt, cellScope(options.out, cell));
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
  const valid = cells.filter(r => !['HARNESS_ERROR', 'agent_unavailable', 'interrupted'].includes(String(r.verdict)));
  const names = records[0]?.selected as Agent[];
  const count = (rows: LedgerRecord[], arm: string, key = 'verifiedFixed') => rows.filter(r => r.arm === arm && r[key]).length;
  const paired = valid.filter(row => valid.some(other => other.agent === row.agent && other.testId === row.testId && other.arm !== row.arm));
  const pairs = paired.length / 2;
  const claims = (rows: LedgerRecord[]) => rows.filter(r => r.arm === 'bare' && (r.claimedFixed === 'claimed' || r.claimedFixed === true)).length;
  const lines = ['# FlakeLedger Arena', '',
    '| Agent | Harness errors | Bare claimed | Bare verified | False claims | FlakeLedger verified | Attempts | Guard rejections | Input / output tokens | USD total | USD / verified fix |',
    '|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|'];
  for (const agent of names) {
    const rows = valid.filter(r => r.agent === agent);
    const errors = cells.filter(r => r.agent === agent && r.verdict === 'HARNESS_ERROR').length;
    const attempts = records.filter(r => r.action === 'attempt' && r.agent === agent);
    const fl = rows.filter(r => r.arm === 'flakeledger');
    const bare = count(rows, 'bare'), verified = count(fl, 'flakeledger');
    const tokens = `${usageTotal(attempts, 'inputTokens')} / ${usageTotal(attempts, 'outputTokens')}`;
    lines.push(`| ${agent} | ${errors} | ${claims(rows)} | ${bare} | ${count(rows, 'bare', 'falseClaim')} | ${verified} | ` +
      `${total(fl, 'attempts') ?? '—'} | ${total(fl, 'guardRejections') ?? '—'} | ${tokens} | ` +
      `${usageTotal(attempts, 'costUsd')} | ${usageTotal(attempts, 'costUsd', bare + verified)} |`);
  }
  const n = names.length * targets.length;
  const rate = (arm: string) => `${count(valid, arm)}/${valid.filter(r => r.arm === arm).length}`;
  lines.push('', `FlakeLedger caught ${count(valid, 'bare', 'falseClaim')} false 'fixed' claims; verified fixes ` +
    `${rate('bare')} bare vs ${rate('flakeledger')} with FlakeLedger`, '',
    `Scheduled cells: ${2 * n}.`,
    `Paired cells (both arms valid): ${pairs}; verified bare ${count(paired, 'bare')}/${pairs} vs FlakeLedger ${count(paired, 'flakeledger')}/${pairs}`, '',
    `Valid cells: ${valid.length}/${2 * n} (excludes harness errors, unavailable agents and interrupted cells).`, '',
    'Every agent runs with its own sandbox and approval defaults inside a disposable git worktree; Codex uses workspace-write with the Windows MXC sandbox.',
    Number(records[0]?.version) >= 4 ? 'Claim: nonzero exit, timeout, incomplete outcome or sentence-initial refusal/failure = not_claimed; otherwise empty finalText = unknown, nonempty = claimed.' + (records[0]?.version === 5 ? ' A message saying no edits were made is not_claimed.' : '') : 'Legacy boolean claim classification.',
    `4 synthetic flaky tests x ${names.length} agents x 2 arms, one run each; not a general coding benchmark.`, '',
    'False claims are bare claims rejected by independent judgment. Attempts and guard rejections cover the FlakeLedger arm.',
    'Tokens and cost combine both arms; partial means some attempts lack usage, n/a means unavailable. Claude and OpenCode lack shell and web tools.',
    `Finished cells: ${cells.length}/${2 * n}. ` +
    `Unavailable: ${cells.filter(r => r.verdict === 'agent_unavailable').length}; interrupted: ${cells.filter(r => r.verdict === 'interrupted').length}.`, '');
  writeFileSync(join(out, 'results.json'), JSON.stringify(records, null, 2) + '\n');
  writeFileSync(join(out, 'summary.md'), lines.join('\n'));
}

async function locked<T>(out: string, run: () => T) {
  const lock = await acquireLock(out, { resume: false, recoverExpired: false });
  try { return await run(); } finally { lock.release(); }
}

export async function arena(options: Omit<Options, 'timeoutSec'> & { timeoutSec?: number }) {
  return locked(options.out, () => runArena({ ...options, timeoutSec: options.timeoutSec ?? fixerBudgetSec }));
}

async function runArena(options: Options) {
  const { repoDir, out, selected, timeoutSec } = options;
  if (!Number.isInteger(timeoutSec) || timeoutSec < 1 || timeoutSec > 2147482 || !selected.length ||
      new Set(selected).size !== selected.length || selected.some(a => !agents.includes(a))) throw new Error('Invalid agents or timeout');
  const baseCommit = (await git(repoDir, 'rev-parse', 'HEAD')).trim();
  const preflightHash = hash(requirePreflight(out, selected, baseCommit));
  const file = ledger(out);
  const { token } = JSON.parse(readFileSync(join(out, '.lock'), 'utf8'));
  const outputs = ['preflight.json', 'results.jsonl', 'summary.md', 'results.json', '.lock', '.lock.recover', `.lock.${token}.tmp`].map(name => relative(repoDir, join(out, name)).split(sep).join('/'));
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
  const config = { action: 'protocol', version: 5, preflightHash, baseCommit, selected, timeoutSec };
  if (!records.length) appendLine(file, config);
  else if (records[0]?.preflightHash !== preflightHash || records[0]?.version !== config.version || records.some(r => r.baseCommit !== baseCommit) || records[0]?.timeoutSec !== timeoutSec ||
      JSON.stringify(records[0]?.selected) !== JSON.stringify(selected)) throw new Error('Arena protocol changed; choose a new --out');
  if (records.length) validate(records, false);
  const cases = new Map<string, FixEvidence>();
  for (const { testId } of targets) cases.set(testId, await baseline(options, repairTask(testId, baseCommit), records));
  await playSchedule(options, baseCommit, cases, records, check);
  report(out);
}

async function playSchedule(options: Options, baseCommit: string, cases: Map<string, FixEvidence>, records: LedgerRecord[], check: () => Promise<void>) {
  const { repoDir, out, selected } = options;
  const file = ledger(out);
  const cleanupWorktree = arenaCleanup(out, baseCommit);
  const workers = new Map<Agent, Worker>();
  const versions = new Map<Agent, string | null>();
  const configure = options.configure ?? prepare;
  const agentCwd = canonicalDir(repoDir);
  for (const agent of selected) {
    const saved = records.find(r => r.action === 'availability' && r.agent === agent);
    if (saved) { versions.set(agent, saved.version as string | null); continue; }
    await check();
    try { workers.set(agent, await configure(agent, agentCwd)); } catch { /* unavailable for both arms */ }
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
      for (let n = 1; n <= 3; n++) await cleanupWorktree(repoDir, scratch(repoDir, testId, n, cellScope(out, cell)));
      const history = past.filter(r => r.action === 'attempt');
      const interrupted = !history.length || (arm === 'flakeledger' && retry(history));
      appendLine(file, { ...finish, ...metrics(history, interrupted) });
      continue;
    }
    await check();
    if (version && !workers.has(agent)) workers.set(agent, await configure(agent, agentCwd, agent, version));
    const worker = workers.get(agent);
    appendLine(file, { action: 'cell_started', ...cell });
    const result = worker ? await play(options, cell, cases.get(testId)!, worker, check) : metrics([]);
    appendLine(file, { ...finish, ...result });
    await check();
  }
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { preflight: { type: 'boolean' }, out: { type: 'string' }, agents: { type: 'string' },
    'timeout-sec': { type: 'string' }, 'summary-only': { type: 'boolean' }, 'allow-dirty': { type: 'boolean' } } });
  const out = resolve(values.out ?? `runs/arena-${new Date().toISOString().slice(0, 10)}`);
  const selected = (values.agents ?? agents.join(',')).split(',') as Agent[];
  if (new Set(selected).size !== selected.length || selected.some(a => !agents.includes(a))) throw new Error('Invalid agents');
  if (values.preflight) await locked(out, () => preflight(selected, out));
  else if (values['summary-only']) await locked(out, () => report(out));
  else await arena({ repoDir: process.cwd(), out, selected,
    timeoutSec: values['timeout-sec'] === undefined ? undefined : Number(values['timeout-sec']), allowDirty: values['allow-dirty'] });
}

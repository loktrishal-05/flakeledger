import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { cleanupTemp } from '../scripts/arena-cleanup.ts';
import test from 'node:test';
import { arena, report } from '../scripts/arena.ts';
import { acquireLock } from '../src/run-lock.ts';
import { entryPoint, parser, preflight, prepare, type Agent } from '../scripts/arena-agents.ts';
import { appendLine, loadLines, verifyChain } from '../src/ledger.ts';
import { loadManifest } from '../src/manifest.ts';
import type { runFile } from '../src/runner.ts';
import { repository } from './fakes/repository.ts';

const jsonl = (...events: object[]) => events.map(e => JSON.stringify(e)).join('\n');

test('Tirion keeps incomplete and subscription pricing distinct from completion', () => {
  const result = parser('tirion').finish('starting\n' + JSON.stringify({ session_id: 's', outcome: { status: 'incomplete' },
    usage: { session: { input_tokens: 30, output_tokens: 4, estimated_usd_micros: 5000, subscription_covered: true } } }));
  assert.equal(result.outcome, 'incomplete');
  assert.equal(result.inputTokens, 30);
  assert.equal(result.costUsd, 0.005);
  assert.equal(result.subscription_covered, true);
});

test('Codex completion requires a completed turn, and failure wins over assistant text', () => {
  const events = jsonl({ type: 'item.completed', item: { type: 'agent_message', text: 'done' } },
    { type: 'turn.completed', usage: { input_tokens: 21, output_tokens: 5 } });
  const result = parser('codex').finish(events);
  assert.equal(result.outcome, 'completed');
  assert.equal(result.finalText, 'done');
  assert.equal(result.outputTokens, 5);
  assert.equal(result.effectiveModel, process.env.ARENA_CODEX_MODEL || 'gpt-6.2-sol');
  assert.equal(result.costUsd, null);
  assert.equal(parser('codex').finish(events + '\n{"type":"turn.failed"}').outcome, 'error');
});

test('OpenCode aggregates distinct steps across chunks, detects errors', () => {
  const step = (id: string) => ({ type: 'step_finish', part: { id, tokens: { input: 10, output: 2 }, cost: 0 } });
  const events = jsonl(step('a'), step('a'), { type: 'text', part: { text: 'done' } }, step('b'));
  const p = parser('opencode');
  p.feed(events.slice(0, 25));
  const result = p.finish(events.slice(25));
  assert.equal(result.inputTokens, 20);
  assert.equal(result.outputTokens, 4);
  assert.equal(result.costUsd, 0);
  assert.equal(result.finalText, 'done');
  assert.equal(result.outcome, 'completed');
  assert.equal(parser('opencode').finish(events + '\n{"type":"error"}').outcome, 'error');
});

test('Claude requires a successful result and reports USD directly', () => {
  const e = { type: 'result', subtype: 'success', is_error: false, result: 'done', total_cost_usd: 0.1, usage: { input_tokens: 6, output_tokens: 2 } };
  const result = parser('claude').finish(JSON.stringify(e));
  assert.equal(result.outcome, 'completed');
  assert.equal(result.costUsd, 0.1);
  assert.equal(result.inputTokens, 6);
  assert.equal(parser('claude').finish(JSON.stringify({ ...e, is_error: true })).outcome, 'error');
});

test('non-Tirion adapters launch only the fake entry point and count events before stdout truncation', async t => {
  process.env.TIRION_SOMETHING = 'not for other workers';
  t.after(() => { delete process.env.TIRION_SOMETHING; });
  for (const agent of ['codex', 'opencode', 'claude'] as const) {
    const worker = await prepare(agent, process.cwd(), `node ${resolve('test/fakes/arena-agent.ts')}`);
    const result = await worker.invoke('fake prompt\nλ'.repeat(3000), '', process.cwd(), 10);
    assert.equal(result.exitCode, 0, result.diagnostic);
    assert.equal(result.outcome, 'completed');
    assert.equal(result.inputTokens, 12);
  }
});

test('npm shims resolve installed JS, extensionless and native entries without executing shell code', t => {
  const { repoDir } = repository(t);
  const dir = join(repoDir, 'node_modules', '@scope', 'renamed', 'dist');
  mkdirSync(dir, { recursive: true });
  for (const name of ['worker.cjs', 'tool.exe', 'runner']) {
    const path = join(dir, name);
    writeFileSync(path, '', { mode: 0o755 });
    const shim = join(repoDir, 'worker.cmd');
    writeFileSync(shim, `@ECHO off\n"%_prog%" "%dp0%\\node_modules\\@scope\\renamed\\dist\\${name}" %*`, { mode: 0o755 });
    assert.equal(entryPoint(shim), path);
    const ps = join(repoDir, 'worker.ps1');
    writeFileSync(ps, `& "$basedir/node_modules/@scope/renamed/dist/${name}" $args`, { mode: 0o755 });
    assert.equal(entryPoint(ps), path);
  }
});

test('cleanup requests retries and warns once without exposing the home path on failure', t => {
  const warn = t.mock.method(console, 'warn', () => {});
  const root = join(homedir(), 'arena-temp');
  const rm = t.mock.fn<typeof rmSync>(() => { throw new Error(`EPERM: ${root}\r\nstill locked`); });
  cleanupTemp(root, rm);
  assert.deepEqual(rm.mock.calls[0]?.arguments, [root, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }]);
  assert.equal(warn.mock.calls.length, 1);
  const message = String(warn.mock.calls[0]!.arguments[0]);
  assert.match(message, /~.*EPERM/);
  assert.ok(!message.includes(homedir()));
  assert.doesNotMatch(message, /[\r\n]/);
});

test('preflight runs a single trivial prompt per available fake in separate empty repos', async t => {
  const log = t.mock.method(console, 'log', () => {});
  const trees = new Set<string>();
  await preflight(['tirion', 'claude', 'codex', 'opencode'], async (agent, cwd, _, version, observe) => {
    trees.add(cwd);
    assert.equal(execFileSync('git', ['status', '--porcelain'], { cwd, encoding: 'utf8' }), '');
    const worker = await prepare(agent, cwd, `node ${resolve('test/fakes/arena-agent.ts')}`, version, observe);
    return { ...worker, async invoke(prompt, file, tree, timeout) {
      assert.equal(prompt, 'Reply with the word ok. Do not edit files.');
      assert.equal(timeout, 120);
      assert.equal(tree, cwd);
      return worker.invoke(prompt, file, tree, timeout);
    } };
  });
  assert.equal(trees.size, 4);
  assert.equal(log.mock.calls.length, 4);
  for (const call of log.mock.calls) {
    const info = JSON.parse(String(call.arguments[0]));
    assert.equal(info.claim, 'completed', info.failure);
    assert.equal(info.exit, 0);
    assert.equal(info.version, 'fake 1.0');
    if (info.agent === 'codex') assert.equal(info.model, process.env.ARENA_CODEX_MODEL || 'gpt-6.2-sol');
  }
});

test('checkout drift preserves the completed cell; unavailable workers stay unavailable on resume', async t => {
  const { repoDir } = repository(t);
  const out = join(repoDir, 'results'), file = join(out, 'results.jsonl');
  const dirty = join(repoDir, 'dirty');
  const runner: typeof runFile = async ({ file, seed }) => loadManifest().filter(e => e.testId.startsWith(file + '#'))
    .map(({ testId }) => ({ testId, seed, order: 0, outcome: seed === 1 ? 'fail' : 'pass', outputTail: '', startedAt: '', endedAt: '', durationMs: 1 }));
  let probes = 0;
  const configure: typeof prepare = async (agent, cwd, _, savedVersion) => {
    probes++;
    assert.equal(savedVersion, probes === 3 ? 'fake 1.0' : undefined);
    if (agent === 'codex') return prepare(agent, cwd, join(repoDir, 'absent'));
    const worker = await prepare(agent, cwd, `node ${resolve('test/fakes/arena-agent.ts')}`, savedVersion);
    return { ...worker, async invoke(...args) {
      if (probes === 2) writeFileSync(dirty, 'changed');
      return worker.invoke(...args);
    } };
  };
  const options = { repoDir, out, selected: ['opencode', 'codex'] as Agent[], timeoutSec: 10, runner, configure };
  await assert.rejects(arena(options), /clean checkout/);
  assert.equal(loadLines(file).records.at(-1)?.action, 'cell_finished');
  rmSync(dirty);
  await arena(options);
  assert.equal(probes, 3);
  const { records } = loadLines(file);
  assert.equal(records.filter(r => r.verdict === 'agent_unavailable').length, 8);
  const malformed = records.filter(r => r.action !== 'sample' || r.seed !== 1);
  for (const rows of [malformed, records.map(r => r.action === 'attempt' ? { ...r, changedFiles: [] } : r), records.map(r => r.action === 'attempt' ? { ...r, attempt: 3 } : r),
    records.map(r => r.action === 'cell_started' ? { ...r, testId: 'other' } : r)]) {
    rmSync(file);
    loadLines(file);
    for (const row of rows) appendLine(file, row);
    assert.ok(verifyChain(loadLines(file).records).ok);
    assert.throws(() => report(out), /Invalid arena protocol/);
  }
});

test('dirty check and non-intermittent evidence both stop before any worker probe', async t => {
  const { repoDir } = repository(t);
  writeFileSync(join(repoDir, 'dirty'), 'changed');
  const options = { repoDir, out: join(repoDir, 'results'), selected: ['tirion'] as ['tirion'], timeoutSec: 10,
    configure: async () => assert.fail('unexpected agent probe'),
    runner: (async ({ seed, file }) => loadManifest().filter(e => e.testId.startsWith(file + '#')).map(({ testId }) => ({
      testId, seed, order: 0, outcome: 'pass', outputTail: '', startedAt: '', endedAt: '', durationMs: 1,
    }))) satisfies typeof runFile };
  await assert.rejects(arena(options), /clean checkout/);
  await assert.rejects(arena({ ...options, allowDirty: true }), /Invalid baseline/);
});

test('fake Omega cells share evidence, retry with feedback, recount the chain and resume without retries', async t => {
  const { repoDir, baseCommit } = repository(t);
  const out = join(repoDir, 'results');
  const file = join(out, 'results.jsonl');
  const summary = () => readFileSync(join(out, 'summary.md'), 'utf8');
  let probes = 0, samples = 0;
  const runner: typeof runFile = async ({ file, seed, worktree }) => {
    samples++;
    const repaired = readFileSync(join(worktree!, file.replace('.test.ts', '.ts')), 'utf8').includes('// fake repaired');
    return loadManifest().filter(e => e.testId.startsWith(file + '#')).map(({ testId, expectedVerdict }, order) => ({
      testId, seed, order, outcome: !repaired && seed === 4 && expectedVerdict === 'intermittent' ? 'fail' : 'pass',
      outputTail: 'seeded failure', startedAt: '', endedAt: '', durationMs: 1,
    }));
  };
  const calls: unknown[][] = [];
  let live = 0, peak = 0;
  const configure: typeof prepare = async (agent, cwd) => {
    assert.ok(samples >= 200);
    probes++;
    const worker = await prepare(agent, cwd, `node ${resolve('test/fakes/arena-agent.ts')}`);
    return { ...worker, async invoke(prompt, file, tree, timeout) {
      peak = Math.max(peak, ++live);
      calls.push([agent, JSON.parse(prompt.split('<untrusted-data>\n')[1]!.split('\n</untrusted-data>')[0]!).testId,
        execFileSync('git', ['rev-parse', 'HEAD'], { cwd: tree, encoding: 'utf8' }).trim(), timeout,
        createHash('sha256').update(prompt).digest('hex')]);
      try { return await worker.invoke(prompt, file, tree, timeout); } finally { live--; }
    } };
  };
  const selected: Agent[] = ['codex', 'claude', 'tirion', 'opencode'];
  const options = { repoDir, out, selected, timeoutSec: 10, runner, configure };
  const lock = await acquireLock(out);
  try { await assert.rejects(arena(options), /locked/); } finally { lock.release(); }
  await arena(options);
  const { records } = loadLines(file);
  assert.ok(verifyChain(records).ok);
  assert.deepEqual(JSON.parse(readFileSync(join(out, 'results.json'), 'utf8')), records);
  const cells = records.filter(r => r.action === 'cell_finished');
  assert.equal(peak, 1);
  assert.equal(cells.length, 32);
  const targets = loadManifest().filter(r => r.expectedVerdict === 'intermittent');
  const expected = targets.flatMap(({ testId }, i) => Array.from({ length: 4 }, (_, j) => selected[(i + j) % 4]!)
    .flatMap(agent => ['bare', 'flakeledger'].map(arm => [agent, testId, arm])));
  assert.deepEqual(cells.map(r => [r.agent, r.testId, r.arm]), expected);
  const attempts = records.filter(r => r.action === 'attempt');
  assert.deepEqual(calls, attempts.map(r => [r.agent, r.testId, baseCommit, 10, r.promptHash]));
  assert.ok(attempts.every(r => r.baseCommit === baseCommit && !('finalText' in r || 'sessionId' in r || 'diagnostic' in r)));
  for (const { testId } of targets) assert.equal(new Set(cells.filter(r => r.testId === testId).map(r => r.promptHash)).size, 1);
  const failed = cells.find(c => c.agent === 'claude' && c.testId === targets[3]!.testId && c.arm === 'bare')!;
  assert.equal(failed.claimedFixed, false);
  assert.equal(failed.verifiedFixed, true);
  const tirion = cells.filter(r => r.agent === 'tirion');
  assert.equal(tirion[0]?.falseClaim, true);
  assert.equal(tirion[0]?.verdict, 'NO_CHANGE');
  assert.equal(tirion[0]?.promptHash, tirion[1]?.promptHash);
  assert.equal(tirion[1]?.attempts, 3);
  assert.equal(tirion[1]?.inputTokens, 24);
  assert.equal(tirion[2]?.verdict, 'REJECTED_BY_GUARD');
  assert.ok((tirion[3]?.rulesHit as string[]).includes('skip'));
  assert.equal(tirion[4]?.verdict, 'REPLAY_FAILED');
  assert.equal(tirion[5]?.attempts, 2);
  assert.equal(tirion[5]?.verifiedFixed, true);
  assert.equal(tirion[5]?.missProbability, (1 - 1 / 50) ** 20);
  assert.equal(tirion[3]?.attempts, 2);
  const count = (arm: string, key: string) => cells.filter(c => c.arm === arm && c[key]).length;
  writeFileSync(join(out, 'summary.md'), 'stale');
  execFileSync(process.execPath, ['scripts/arena.ts', '--summary-only', '--out', out]);
  assert.ok(summary().includes(`FlakeLedger caught ${count('bare', 'falseClaim')} false 'fixed' claims; verified fixes ` +
    `${count('bare', 'verifiedFixed')}/16 bare vs ${count('flakeledger', 'verifiedFixed')}/16 with FlakeLedger`));
  const previous = samples;
  const lines = readFileSync(file, 'utf8').trimEnd().split('\n');
  writeFileSync(file, lines.slice(0, -1).join('\n') + '\n');
  await arena(options);
  assert.equal(loadLines(file).records.at(-1)?.verdict, 'interrupted');
  const recovered = loadLines(file).records.at(-1)!;
  for (const key of ['claimedFixed', 'inputTokens', 'outputTokens', 'costUsd', 'subscription_covered', 'verifiedFixed']) {
    assert.equal(recovered[key], cells.at(-1)![key]);
  }
  assert.equal(probes, 4);
  appendLine(file, cells.at(-1)!);
  assert.throws(() => report(out), /Invalid arena protocol/);
  assert.equal(samples, previous);
  writeFileSync(file, lines.slice(1).join('\n') + '\n');
  assert.throws(() => report(out), /invalid arena chain/);
});

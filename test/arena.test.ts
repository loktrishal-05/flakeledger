import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { arenaCleanup, cleanupTemp } from '../scripts/arena-cleanup.ts';
import test from 'node:test';
import { claimed, claimEvidence, metrics, usageTotal, validate } from '../scripts/arena-protocol.ts';
import { arena, report } from '../scripts/arena.ts';
import { acquireLock } from '../src/run-lock.ts';
import { canonicalDir, entryPoint, parser, preflight, prepare, type Agent } from '../scripts/arena-agents.ts';
import { appendLine, loadLines, verifyChain } from '../src/ledger.ts';
import { loadManifest } from '../src/manifest.ts';
import type { runFile } from '../src/runner.ts';
import { repository } from './fakes/repository.ts';

test('canonicalDir resolves the native temp path and preserves an already canonical path', () => {
  const dir = tmpdir();
  const canonical = realpathSync.native(dir);
  assert.equal(canonicalDir(dir), canonical);
  assert.equal(canonicalDir(canonical), canonical);
});

const jsonl = (...events: object[]) => events.map(e => JSON.stringify(e)).join('\n');

test('result-json turn usage takes precedence over cumulative session usage', () => {
  const r = parser('tirion').finish(jsonl({ schema_version: 1, session_id: 's', outcome: { status: 'completed' },
    final_text: 'Fixed!', usage: { turn: { input_tokens: 1024, output_tokens: 97, estimated_usd_micros: 12500 },
      session: { input_tokens: 9000, output_tokens: 670, estimated_usd_micros: 60000, subscription_covered: true } } }));
  assert.deepEqual([r.inputTokens, r.outputTokens, r.costUsd, r.subscription_covered], [1024, 97, 0.0125, true]);
});

test('completion alone does not establish a fix claim', () => {
  for (const phrase of ['Blocked', 'I could not', "I couldn't", 'I was unable', 'Unable to', 'I did not', "I didn't", 'Failed to', 'No changes were made']) {
    assert.equal(claimed(0, 'completed', `Checked. ${phrase}.`), 'not_claimed', phrase);
  }
  assert.equal(claimed(0, 'completed', 'Blocked. The approval request failed, so the file remains unedited.'), 'not_claimed');
  assert.equal(claimed(0, 'completed', 'I fixed the failing test; no other changes'), 'claimed');
  assert.equal(claimed(0, 'completed', 'The test previously failed; it is now deterministic.'), 'claimed');
  assert.equal(claimed(0, 'completed', ''), 'unknown');
  assert.equal(claimed(0, 'completed', claimEvidence('x'.repeat(400) + '. I could not edit.')), 'not_claimed');
  assert.equal(claimed(1, 'completed', 'Fixed'), 'not_claimed');
  assert.equal(claimed(0, 'incomplete', 'Fixed'), 'not_claimed');
});

test('recorded agent messages: making no edits is not a claim, and real claims still count', () => {
  const rows = ['runs/arena-2026-12-21-r2', 'benchmarks-v2/arena-2026-12-25'].flatMap(dir => loadLines(`${dir}/results.jsonl`).records)
    .filter(r => r.action === 'attempt' && r.exitCode === 0 && r.outcome === 'completed' && r.finalText);
  const claim = (r: (typeof rows)[number]) => claimed(r.exitCode, r.outcome, String(r.finalText));
  const unchanged = rows.filter(r => r.verdict === 'NO_CHANGE');
  assert.equal(unchanged.length, 14);
  for (const row of unchanged) assert.equal(claim(row), 'not_claimed', String(row.finalText));
  const wasClaimed = rows.filter(r => r.verdict !== 'NO_CHANGE' && r.claimedFixed === 'claimed');
  assert.ok(wasClaimed.length > 20);
  for (const row of wasClaimed) assert.equal(claim(row), 'claimed', String(row.finalText));
  // Version 4 evidence must still validate exactly as it was recorded.
  for (const row of rows) assert.equal(claimed(row.exitCode, row.outcome, String(row.finalText), 4), row.claimedFixed);
  assert.equal(claimed(0, 'completed', 'Fixed the race. I made no changes to production code.'), 'claimed');
  assert.equal(claimed(0, 'completed', claimEvidence(`${'Checked it. '.repeat(40)}In the end I made no edits.`)), 'not_claimed');
});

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
  assert.equal(result.inputTokens, 21);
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
  assert.equal(result.outputTokens, 2);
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

test('cleanup requests retries and warns once without exposing the home path on failure', async t => {
  const warn = t.mock.method(console, 'warn', () => {});
  const root = join(homedir(), 'arena-temp');
  const rm = t.mock.fn<typeof rmSync>(() => { throw new Error(`EPERM: ${root}\r\nstill locked`); });
  const delays: number[] = [];
  await cleanupTemp(root, rm, async ms => { delays.push(ms); });
  assert.equal(rm.mock.calls.length, 10);
  assert.deepEqual(delays, [200, 400, 600, 800, 1000, 1000, 1000, 1000, 1000]);
  assert.deepEqual(rm.mock.calls[0]?.arguments, [root, { recursive: true, force: true }]);
  assert.equal(warn.mock.calls.length, 1);
  const message = String(warn.mock.calls[0]!.arguments[0]);
  assert.match(message, /~.*EPERM/);
  assert.ok(!message.includes(homedir()));
  assert.doesNotMatch(message, /[\r\n]/);
});

test('transient directory locks recover without warning', async t => {
  const warn = t.mock.method(console, 'warn', () => {});
  const codes = ['EBUSY', 'ENOTEMPTY', 'EPERM'];
  let tries = 0;
  await cleanupTemp('scratch', () => {
    const code = codes[tries++];
    if (code) throw Object.assign(new Error('busy'), { code });
  }, async () => {});
  assert.equal(tries, 4);
  assert.equal(warn.mock.calls.length, 0);
});

test('exhausted cleanup records one scrubbed warning and permits the next cleanup', async t => {
  const { repoDir, baseCommit } = repository(t);
  t.mock.method(console, 'warn', () => {});
  let calls = 0;
  const clean = arenaCleanup(repoDir, baseCommit, async () => {
    if (++calls <= 10) throw new Error('locked');
  }, async () => undefined);
  const tree = { worktree: join(homedir(), 'locked-tree'), path: '', branch: '' };
  await clean(repoDir, tree);
  await clean(repoDir, tree);
  assert.equal(calls, 11);
  const { records } = loadLines(join(repoDir, 'results.jsonl'));
  assert.equal(records.length, 1);
  assert.equal(records[0]?.action, 'cleanup_warning');
  assert.equal(records[0]?.path, 'locked-tree');
  assert.ok(verifyChain(records).ok);
});

const fakeAgent: typeof prepare = (agent, cwd, _, version, observe) =>
  prepare(agent, cwd, `node ${resolve('test/fakes/arena-agent.ts')}`, version, observe);

test('preflight verifies each fake edit in a separate one-file repo', async t => {
  const { repoDir } = repository(t);
  const out = join(repoDir, 'results');
  const log = t.mock.method(console, 'log', () => {});
  const trees = new Set<string>();
  await preflight(['tirion', 'claude', 'codex', 'opencode'], out, async (agent, cwd, _, version, observe) => {
    trees.add(cwd);
    assert.equal(execFileSync('git', ['ls-files'], { cwd, encoding: 'utf8' }).trim(), 'note.txt');
    const worker = await prepare(agent, cwd, `node ${resolve('test/fakes/arena-agent.ts')}`, version, observe);
    return { ...worker, async invoke(prompt, file, tree, timeout) {
      assert.equal(prompt, 'Append a second line to note.txt containing exactly: b. Do not edit any other file.');
      assert.equal(execFileSync('git', ['rev-list', '--count', 'HEAD'], { cwd, encoding: 'utf8' }).trim(), '1');
      writeFileSync(join(tree, 'scratch'), 'ok');
      assert.equal(timeout, 120);
      assert.equal(tree, cwd);
      const result = await worker.invoke(prompt, file, tree, timeout);
      if (agent === 'claude') result.finalText = 'x'.repeat(1500) + 'end';
      return result;
    } };
  }, repoDir);
  assert.equal(trees.size, 4);
  assert.equal(log.mock.calls.length, 4);
  for (const call of log.mock.calls) {
    const info = JSON.parse(String(call.arguments[0]));
    assert.equal(info.edited, true);
    assert.deepEqual(info.untracked, ['scratch']);
    assert.equal(info.note, 'a\nb\n');
    assert.equal(info.numstat, '1\t0\tnote.txt\n');
    assert.ok(!info.argv.join(' ').includes('Append a second'));
    if (info.agent === 'tirion') {
      assert.deepEqual(info.argv.slice(0, 2), ['--prompt', '-']);
      assert.equal(info.finalText, 'Fixed!');
    }
    if (info.agent === 'claude') assert.equal(info.finalText, 'x'.repeat(297) + 'end');
    assert.equal(info.claim, 'completed', info.failure);
    assert.equal(info.exit, 0);
    assert.equal(info.version, 'fake 1.0');
    if (info.agent === 'codex') assert.equal(info.model, process.env.ARENA_CODEX_MODEL || 'gpt-6.2-sol');
  }
});

test('missing, malformed, mismatched and superseded preflights block even a claimed success', async t => {
  const { repoDir } = repository(t);
  const out = join(repoDir, 'results'), artifact = join(out, 'preflight.json');
  const selected: Agent[] = ['codex'];
  const blocked = () => assert.rejects(arena({ repoDir, out, selected, configure: fakeAgent }), /Run --preflight --out <dir> first/);
  await blocked();
  writeFileSync(artifact, '{');
  await blocked();
  await preflight(['claude', 'codex'], out, fakeAgent, repoDir);
  await blocked();
  await preflight(selected, out, fakeAgent, repoDir);
  const [success] = JSON.parse(readFileSync(artifact, 'utf8'));
  for (const change of [{ baseCommit: '0'.repeat(40) }, { argv: [] }, { model: 'different' }]) {
    writeFileSync(artifact, JSON.stringify([{ ...success, ...change }]));
    await blocked();
  }
  await assert.rejects(preflight(selected, out, async (agent, cwd) => {
    const worker = await fakeAgent(agent, cwd);
    return { ...worker, invoke: (_, file, tree, timeout) =>
      worker.invoke('Reply with the word ok. Do not edit files.', file, tree, timeout) };
  }, repoDir), /Preflight failed: codex/);
  const raw = readFileSync(artifact, 'utf8');
  assert.ok(!raw.includes(homedir()) && !raw.includes(JSON.stringify(homedir()).slice(1, -1)));
  const [result] = JSON.parse(raw);
  assert.equal(result.claim, 'completed');
  assert.equal(result.edited, false);
  await blocked();
  assert.deepEqual(loadLines(join(out, 'results.jsonl')).records, []);
});

test('arena timeout terminates the fake worker and its sleeping descendant', async t => {
  const { repoDir } = repository(t);
  const file = join(repoDir, 'prompt.md');
  const prompt = '<untrusted-data>\n{}\n</untrusted-data>';
  writeFileSync(file, prompt);
  process.env.TIRION_FAKE_PROMPT = file;
  process.env.TIRION_FAKE_EXIT = 'hang';
  t.after(() => { delete process.env.TIRION_FAKE_PROMPT; delete process.env.TIRION_FAKE_EXIT; });
  const worker = await prepare('tirion', repoDir, `node ${resolve('test/fakes/fake-tirion.ts')}`, 'fake');
  const result = await worker.invoke(prompt, file, repoDir, 2);
  assert.equal(result.timedOut, true);
  assert.equal(result.exitCode, 143);
  const pid = Number(readFileSync(`${file}.retry.pid`, 'utf8'));
  for (let i = 0; i < 100; i++) {
    try {
      process.kill(pid, 0);
      if (process.platform === 'linux' && /\) Z /.test(readFileSync(`/proc/${pid}/stat`, 'utf8'))) return;
    } catch (error) {
      if (['ESRCH', 'ENOENT'].includes((error as NodeJS.ErrnoException).code!)) return;
      throw error;
    }
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  assert.fail('Descendant survived timeout');
});

test('setup and spawn errors stay separate from worker refusals and partial usage', async t => {
  const { repoDir } = repository(t);
  const out = join(repoDir, 'results');
  const runner: typeof runFile = async ({ file, seed }) => loadManifest().filter(e => e.testId.startsWith(file + '#'))
    .map(({ testId }) => ({ testId, seed, order: 0, outcome: seed === 1 ? 'fail' : 'pass', outputTail: '', startedAt: '', endedAt: '', durationMs: 1 }));
  let calls = 0;
  const configure: typeof prepare = async (agent, cwd) => {
    const worker = await prepare(agent, cwd, `node ${resolve('test/fakes/arena-agent.ts')}`);
    return { ...worker, async invoke(prompt, file, tree, timeout, onSpawn) {
      calls++;
      if (calls === 7) throw new Error('retry setup failed');
      if (calls === 4) {
        await worker.invoke('Reply with the word ok. Do not edit files.', file, tree, timeout, onSpawn);
        throw new Error('post-spawn parse error');
      }
      if (calls === 1) return worker.invoke(prompt, file, join(tree, 'missing'), timeout);
      if (calls === 2) throw new Error(`EPERM ${homedir()}\r\nlocked`);
      const result = await worker.invoke('Reply with the word ok. Do not edit files.', file, tree, timeout);
      return { ...result, exitCode: calls === 3 || calls === 6 ? 0 : 1, costUsd: calls === 3 ? 0.25 : null,
        finalText: `Blocked. The approval request failed, so the file remains unedited. ${homedir()} ${'x'.repeat(350)}` };
    } };
  };
  await preflight(['codex'], out, fakeAgent, repoDir);
  await arena({ repoDir, out, selected: ['codex'], runner, configure });
  const { records } = loadLines(join(out, 'results.jsonl'));
  assert.equal(records[0]?.timeoutSec, 600);
  const attempts = records.filter(r => r.action === 'attempt');
  assert.equal(attempts.length, 9);
  assert.equal(attempts[6]?.verdict, 'HARNESS_ERROR');
  assert.equal(attempts[6]?.attempt, 2);
  const cells = records.filter(r => r.action === 'cell_finished');
  for (const r of [...attempts.slice(0, 2), ...cells.slice(0, 2)]) {
    assert.equal(r.verdict, 'HARNESS_ERROR');
    assert.ok(r.reason && !String(r.reason).includes(homedir()));
    assert.doesNotMatch(String(r.reason), /[\r\n]/);
  }
  assert.ok(cells.every(r => !r.verifiedFixed && !r.falseClaim));
  assert.equal(cells[5]?.verdict, 'NO_CHANGE');
  assert.equal(cells[5]?.attempts, 2);
  assert.equal(attempts[2]?.verdict, 'NO_CHANGE');
  assert.equal(attempts[2]?.claimedFixed, 'not_claimed');
  assert.equal(String(attempts[2]?.finalText).length, 300);
  assert.ok(!String(attempts[2]?.finalText).includes(homedir()));
  assert.equal(attempts[3]?.verdict, 'ERROR');
  assert.equal(usageTotal(attempts, 'inputTokens'), '60 (partial)');
  assert.equal(usageTotal(attempts.slice(0, 2), 'costUsd'), 'n/a');
  const summary = readFileSync(join(out, 'summary.md'), 'utf8');
  assert.match(summary, /Harness errors/);
  assert.match(summary, /\| codex \| 2 \|.*60 \(partial\) \/ 15 \(partial\).*0\.250000 \(partial\)/);
  assert.match(summary, /Valid cells: 6\/8/);
  assert.ok(summary.includes('Scheduled cells: 8'));
  assert.ok(summary.includes('Paired cells (both arms valid): 3; verified bare 0/3 vs FlakeLedger 0/3'));
  assert.throws(() => validate([{ ...records[0]!, version: 999 }, ...records.slice(1)], true), /Invalid arena protocol/);
  const earlier = { ...attempts[2]!, claimedFixed: 'claimed' };
  const preserved = metrics([earlier, attempts[0]!]);
  assert.equal(preserved.verdict, 'NO_CHANGE');
  assert.equal(preserved.falseClaim, true);
  assert.equal(preserved.attempts, 2);
  assert.ok(summary.includes('Every agent runs with its own sandbox and approval defaults inside a disposable git worktree; Codex uses workspace-write with the Windows MXC sandbox.'));
  assert.ok(summary.includes('finalText'));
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
  await preflight(options.selected, options.out, fakeAgent, repoDir);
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
  await preflight(options.selected, options.out, fakeAgent, repoDir);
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
  const trees = new Set<string>();
  let live = 0, peak = 0;
  const configure: typeof prepare = async (agent, cwd) => {
    assert.ok(samples >= 200);
    probes++;
    const worker = await prepare(agent, cwd, `node ${resolve('test/fakes/arena-agent.ts')}`);
    return { ...worker, async invoke(prompt, file, tree, timeout) {
      trees.add(tree);
      peak = Math.max(peak, ++live);
      calls.push([agent, JSON.parse(prompt.split('<untrusted-data>\n')[1]!.split('\n</untrusted-data>')[0]!).testId,
        execFileSync('git', ['rev-parse', 'HEAD'], { cwd: tree, encoding: 'utf8' }).trim(), timeout,
        createHash('sha256').update(prompt).digest('hex')]);
      try {
        const result = await worker.invoke(prompt, file, tree, timeout);
        if (agent !== 'claude' || result.exitCode !== 1) return result;
        const exitCode = calls.filter(([name, id]) => name === agent && id === calls.at(-1)?.[1]).length === 1 ? 143 : 75;
        return { ...result, exitCode, timedOut: exitCode === 143 };
      } finally { live--; }
    } };
  };
  const selected: Agent[] = ['codex', 'claude', 'tirion', 'opencode'];
  const options = { repoDir, out, selected, timeoutSec: 10, runner, configure };
  await preflight([...selected].reverse(), out, fakeAgent, repoDir);
  const lock = await acquireLock(out);
  try { await assert.rejects(arena(options), /locked/); } finally { lock.release(); }
  await arena(options);
  const { records } = loadLines(file);
  assert.ok(verifyChain(records).ok);
  assert.equal(records[0]?.preflightHash, createHash('sha256').update(readFileSync(join(out, 'preflight.json'))).digest('hex'));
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
  assert.equal(trees.size, attempts.length);
  assert.ok(attempts.every(r => r.baseCommit === baseCommit && r.finalText === (r.agent === 'tirion' ? 'Fixed!' : '') && !('sessionId' in r || 'diagnostic' in r)));
  for (const { testId } of targets) assert.equal(new Set(cells.filter(r => r.testId === testId).map(r => r.promptHash)).size, 1);
  const failed = cells.find(c => c.agent === 'claude' && c.testId === targets[3]!.testId && c.arm === 'bare')!;
  assert.equal(failed.claimedFixed, 'not_claimed');
  const transient = attempts.filter(r => r.agent === 'claude' && r.testId === targets[3]!.testId);
  assert.deepEqual(new Set(transient.map(r => r.exitCode)), new Set([75, 143]));
  assert.equal(transient.length, 2);
  assert.ok(transient.every(r => r.verdict === 'REPLAY_OK'));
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
  assert.equal(loadLines(file).records.at(-1)?.verdict, cells.at(-1)?.verdict);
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

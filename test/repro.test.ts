import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { fingerprint, normalizeFailure } from '../src/fingerprint.ts';
import { appendLine, runKey } from '../src/ledger.ts';
import { radar, radarCommand } from '../src/radar.ts';
import { buildBundle, reproCommand } from '../src/repro.ts';
import { repository } from './fakes/repository.ts';

const file = 'fixture/flaky/random.test.ts';
const testId = `${file}#search returns both matching titles`;

test('the same failure keeps its fingerprint across paths, lines, ids and timings; another failure does not', () => {
  const a = 'AssertionError: took 101.5 ms in C:\\Users\\a\\repo\\src\\x.test.ts:10:5\n    at run (file:///C:/x/y.js:1:2)';
  const b = '\u001b[31mAssertionError: took 99 ms in /home/b/repo/src/x.test.ts:44:9\u001b[39m\n    at other (/z/q.js:9:9)';
  assert.equal(normalizeFailure(a), normalizeFailure(b));
  assert.equal(fingerprint('t', a), fingerprint('t', b));
  assert.notEqual(fingerprint('t', a), fingerprint('u', a));
  assert.notEqual(fingerprint('t', a), fingerprint('t', 'TypeError: x is undefined'));
  // Words made of hex letters are not ids.
  assert.match(normalizeFailure('defaced facade'), /defaced facade/);
});

function run(root: string, name: string, commit: string, startUtc: string, rows: ['pass' | 'fail', string][], id = testId) {
  const dir = join(root, name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ runId: name, commit, dirty: false, startUtc, node: 'v24', platform: 'win32',
    config: { timeoutMs: 10_000 }, expectedVerdicts: [] }));
  rows.forEach(([outcome, outputTail], i) => appendLine(join(dir, 'attempts.jsonl'), { testId: id, seed: i + 1, order: 0, outcome, outputTail,
    startedAt: '', endedAt: '', durationMs: 1, commit, runKey: runKey(commit, id, i + 1, 0) }));
  appendLine(join(dir, 'events.jsonl'), { action: 'shift_finished' });
  return dir;
}

function silence(t: TestContext) {
  const lines: string[] = [];
  t.mock.method(console, 'log', (line: string) => { lines.push(line); });
  return lines;
}

test('radar separates returned, recurring and single failures and names unreadable runs', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'radar-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const root = join(cwd, 'runs');
  const sha = 'a'.repeat(40);
  const first = run(root, 'n1', sha, '2026-01-01T00:00:00.000Z', [['fail', 'wrong order 1'], ['pass', '']]);
  appendLine(join(first, 'events.jsonl'), { action: 'verification_finished', verdict: 'REPLAY_OK', testId, result: { candidateSha: 'c' } });
  run(root, 'n2', sha, '2026-01-02T00:00:00.000Z', [['fail', 'wrong order 2'], ['fail', 'wrong order 3']]);
  run(root, 'n3', sha, '2026-01-03T00:00:00.000Z', [['fail', 'slow']], 'other.test.ts');
  run(root, 'n4', sha, '2026-01-04T00:00:00.000Z', [['fail', 'slow']], 'other.test.ts');
  run(root, 'n5', sha, '2026-01-05T00:00:00.000Z', [['fail', 'once']], 'third.test.ts');
  mkdirSync(join(root, 'broken'));
  writeFileSync(join(root, 'broken/manifest.json'), '{');
  const result = radar(cwd, ['runs', 'missing']);
  assert.deepEqual(result.failures.map(f => f.state), ['returned', 'recurring', 'seen_once']);
  assert.deepEqual([result.failures[0]!.verifiedIn, result.failures[0]!.returnedIn], ['runs/n1', ['runs/n2']]);
  assert.deepEqual([result.runs, result.unreadable], [5, ['runs/broken']]);
  // Both commands name the same failure the same way.
  assert.equal(result.failures.find(f => f.testId === 'third.test.ts')!.id, buildBundle(join(root, 'n5')).fingerprint);
  const lines = silence(t);
  assert.equal(radarCommand(cwd, []), 0);
  assert.ok(lines.some(line => /Check that the fix was merged/.test(line)) && lines.some(line => /Could not read: runs\/broken/.test(line)));
  assert.equal(radarCommand(cwd, ['--json']), 0);
  assert.equal(JSON.parse(lines.at(-1)!).failures.length, 3);
});

test('repro replays the recorded seed in a clean worktree and writes a bundle', async t => {
  const { repoDir, baseCommit, git } = repository(t);
  const lines = silence(t);
  run(join(repoDir, 'runs'), 'n1', baseCommit, '2026-01-01T00:00:00.000Z', [['pass', ''], ['pass', ''], ['pass', ''], ['fail', 'x']]);
  // Later edits in the checkout must not change what is reproduced.
  writeFileSync(join(repoDir, 'fixture/flaky/random.ts'), 'throw new Error("edited");');
  assert.equal(await reproCommand(repoDir, ['--run-dir', 'runs/n1', '--runs', '2', '--out', 'bundle.json']), 0);
  const bundle = JSON.parse(readFileSync(join(repoDir, 'bundle.json'), 'utf8'));
  assert.deepEqual([bundle.seed, bundle.commit, bundle.reproduction.outcomes], [4, baseCommit, { pass: 0, fail: 2, error: 0 }]);
  assert.equal(bundle.reproduction.sameFailure, 0); // The recorded text 'x' is not the real failure, and that is reported.
  assert.ok(lines.some(line => /Reproduced 2\/2/.test(line)));
  assert.equal(git('worktree', 'list').split('\n').length, 1);
  const pass = async ({ seed }: { seed: number }) => [{ testId, seed, order: 0, outcome: 'pass' as const, outputTail: '', startedAt: '', endedAt: '', durationMs: 1 }];
  assert.equal(await reproCommand(repoDir, ['--run-dir', 'runs/n1'], pass), 1);
  assert.ok(lines.some(line => /not proof it is fixed/.test(line)));
  assert.equal(await reproCommand(repoDir, ['--run-dir', 'runs/n1', '--bundle-only']), 0);
});

test('repro refuses missing failures, ambiguous tests and a target run without its repository', async t => {
  const cwd = mkdtempSync(join(tmpdir(), 'repro-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  silence(t);
  const sha = 'b'.repeat(40);
  const dir = run(cwd, 'n1', sha, '2026-01-01T00:00:00.000Z', [['fail', 'x']]);
  assert.throws(() => buildBundle(dir, 'nope'), /No recorded failure/);
  assert.throws(() => buildBundle(dir, testId, 9), /No recorded failure/);
  appendLine(join(dir, 'attempts.jsonl'), { testId: 'b.test.ts', seed: 1, order: 0, outcome: 'fail', outputTail: '', startedAt: '', endedAt: '',
    durationMs: 1, commit: sha, runKey: runKey(sha, 'b.test.ts', 1, 0) });
  assert.throws(() => buildBundle(dir), /choose one with --test/);
  const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ ...manifest, target: true }));
  await assert.rejects(reproCommand(cwd, ['--run-dir', 'n1', '--test', testId]), /--repo/);
  for (const bad of [[], ['--run-dir', 'n1', '--runs', '0'], ['--run-dir', 'n1', '--seed', 'x']]) await assert.rejects(reproCommand(cwd, bad), RangeError);
});

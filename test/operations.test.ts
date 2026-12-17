import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { main } from '../src/cli.ts';
import { doctor, probe } from '../src/doctor.ts';
import { appendLine, runKey } from '../src/ledger.ts';
import { buildReport } from '../src/report.ts';
import { ist, writeRunJson } from '../src/run-data.ts';
import { verifyRun } from '../src/verify-run.ts';

test('command probes distinguish empty output, version output and failure', async () => {
  assert.equal(await probe(process.execPath, ['--version']), true);
  assert.equal(await probe(process.execPath, ['-e', 'process.exit(0)']), false);
  await assert.rejects(probe(process.execPath, ['-e', 'process.exit(1)']), /Command failed/);
});

const healthy = { node: '22.18.0', probe: async () => false, disk: () => 2 ** 32, memory: () => 2 ** 32,
  sonar: async () => 'fail' as const };

test('doctor distinguishes preflight from a passing gate and optional publishing', async () => {
  const result = await doctor(healthy);
  assert.ok(result.ok, result.lines.join('\n'));
  assert.equal(result.lines.length, 12);
  assert.ok(result.lines.every(line => line.startsWith('PASS')));
  const warnings = await doctor({ ...healthy, probe: async name => {
    if (name === 'gh') throw new Error('private');
    return true;
  }, memory: () => 0, disk: () => 0, sonar: async () => 'unknown' });
  assert.equal(warnings.ok, true);
  assert.equal(warnings.lines.filter(line => line.startsWith('WARN')).length, 5);
});

test('doctor continues through failures without disclosing diagnostics', async () => {
  const fail = () => { throw new Error('private'); };
  const result = await doctor({ ...healthy, node: '22.17.9', probe: fail, fixture: fail, writable: fail,
    scrub: text => text, omega: fail, sonar: fail });
  assert.equal(result.ok, false);
  assert.equal(result.lines.filter(line => line.startsWith('FAIL')).length, 7);
  assert.doesNotMatch(result.lines.join('\n'), /private/);
});

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'audit-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = (name: string) => join(dir, name);
  const ts = new Date(0).toISOString();
  const end = new Date(5000).toISOString();
  const commit = 'a'.repeat(40);
  const manifest = { expectedVerdicts: [], commit, startUtc: ts, startIst: ist(ts), endedAtUtc: end, endedAtIst: ist(end) };
  writeRunJson(file('manifest.json'), manifest);
  const attempt = { testId: 'sample', commit, seed: 1, order: 0, outcome: 'pass', runKey: runKey(commit, 'sample', 1, 0) };
  const done = { action: 'attempt_done', ts, runKey: attempt.runKey, outcome: attempt.outcome };
  const effect = { phase: 'DONE', effectKey: 'one' };
  function finish(events: object[] = [done]) {
    appendLine(file('attempts.jsonl'), attempt);
    appendLine(file('events.jsonl'), { action: 'shift_started', ts });
    for (const event of events) appendLine(file('events.jsonl'), event);
    appendLine(file('events.jsonl'), { action: 'shift_finished', ts: end });
    appendLine(file('effects.jsonl'), effect);
    buildReport(dir);
  }
  return { dir, file, finish, attempt, done, effect, manifest };
}

test('verify-run CLI is read-only, including when the report has been edited', async t => {
  const { dir, file, finish } = fixture(t);
  finish();
  process.env.FLAKELEDGER_ALLOW_ABSOLUTE_RUNDIR = '1';
  const log = t.mock.method(console, 'log', () => {});
  const audit = () => main(['verify-run', '--run-dir', dir]);
  assert.equal(await audit(), 0);
  const path = file('morning-report.md');
  const edited = readFileSync(path, 'utf8').replace('pass: 1', 'pass: 9');
  writeFileSync(path, edited);
  assert.equal(await audit(), 1);
  assert.equal(readFileSync(path, 'utf8'), edited);
  assert.match(String(log.mock.calls.at(-1)?.arguments[0]), /FAIL.*recount/);
});

for (const name of ['attempts', 'events', 'effects', 'receipts']) {
  test(`reject torn or forged ${name} chain`, t => {
    const { dir, file, finish } = fixture(t);
    finish();
    const path = file(`${name}.jsonl`);
    appendFileSync(path, '{}');
    assert.equal(verifyRun(dir).ok, false);
    appendFileSync(path, '\n');
    assert.equal(verifyRun(dir).ok, false);
  });
}

for (const mode of ['missing', 'duplicate', 'orphan', 'duplicate runKey', 'duplicate DONE']) {
  test(`reject ${mode} even with valid chains and regenerated report`, t => {
    const { dir, file, finish, done, attempt, effect } = fixture(t);
    if (mode === 'duplicate runKey') appendLine(file('attempts.jsonl'), attempt);
    if (mode === 'duplicate DONE') appendLine(file('effects.jsonl'), effect);
    const events = mode === 'missing' ? [] : [done];
    if (mode === 'duplicate') events.push(done);
    if (mode === 'orphan') events.push({ ...done, runKey: 'orphan' });
    finish(events);
    assert.equal(verifyRun(dir).ok, false);
  });
}

test('require matching commit and UTC/IST endpoints; scan nested files', t => {
  const { dir, file, finish, manifest } = fixture(t);
  finish();
  for (const key of ['commit', 'startUtc', 'startIst', 'endedAtUtc', 'endedAtIst']) {
    writeRunJson(file('manifest.json'), { ...manifest, [key]: undefined });
    assert.equal(verifyRun(dir).ok, false);
  }
  writeRunJson(file('manifest.json'), manifest);
  mkdirSync(file('nested'));
  for (const sample of ['/home/example/file', String.raw`C:\Users\example`, 'ghp_' + 'sample'.repeat(4)]) {
    writeFileSync(file('nested/notes.md'), sample);
    assert.match(verifyRun(dir).summary, /FAIL.*safety/);
  }
});

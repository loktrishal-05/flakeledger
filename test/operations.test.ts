import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { main } from '../src/cli.ts';
import { doctor, probe } from '../src/doctor.ts';
import { appendLine, effectKey, runKey } from '../src/ledger.ts';
import { buildReport, renderReport } from '../src/report.ts';
import { ist, writeRunJson } from '../src/run-data.ts';
import { verifyHeads, verifyRun } from '../src/verify-run.ts';

test('command probes distinguish empty output, version output and failure', async () => {
  assert.equal(await probe(process.execPath, ['--version']), true);
  assert.equal(await probe(process.execPath, ['-e', 'process.exit(0)']), false);
  await assert.rejects(probe(process.execPath, ['-e', 'process.exit(1)']), /Command failed/);
});

const healthy = { node: '22.18.0', disk: () => 2 ** 32, memory: () => 2 ** 32,
  env: { TIRION_MODEL: 'echo', TIRION_SECRET: 'sample-value', GH_TOKEN: 'sample-value' },
  omega: () => '1.0.0', fixture: async () => true, sonar: async () => 'fail' as const };

test('doctor distinguishes preflight from a passing gate and optional publishing', async t => {
  const cwd = mkdtempSync(join(tmpdir(), 'doctor-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  let tirionEnv;
  const result = await doctor({ ...healthy, cwd, probe: async (name, _args, env) => {
    if (name === 'tirion') tirionEnv = env;
    return false;
  } });
  assert.deepEqual(tirionEnv, { TIRION_MODEL: 'echo' });
  assert.ok(result.ok, result.lines.join('\n'));
  assert.equal(result.lines.length, 12);
  assert.ok(result.lines.every(line => line.startsWith('PASS')));
  const warnings = await doctor({ ...healthy, cwd, probe: async name => {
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
  assert.equal(result.lines.filter(line => line.startsWith('FAIL')).length, 6);
  // Hunting, reports and audits work without Tirion.
  assert.match(result.lines.join('\n'), /^WARN Tirion/m);
  assert.doesNotMatch(result.lines.join('\n'), /private/);
});

function fixture(t: TestContext, duration = 5000) {
  const dir = mkdtempSync(join(tmpdir(), 'audit-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = (name: string) => join(dir, name);
  const ts = new Date(0).toISOString();
  const end = new Date(duration).toISOString();
  const commit = 'a'.repeat(40);
  const manifest = { expectedVerdicts: [], commit, startUtc: ts, startIst: ist(ts), endedAtUtc: end, endedAtIst: ist(end) };
  writeRunJson(file('manifest.json'), manifest);
  const attempt = { startedAt: ts, endedAt: end, testId: 'sample', commit, seed: 1, order: 0, outcome: 'pass', runKey: runKey(commit, 'sample', 1, 0) };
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
  assert.equal(await main(['verify-run', '--run-dir', dir, '--official']), 1);
  assert.equal(await main(['verify-run', '--run-dir', dir, '--max-gap-min', '0.05']), 1);
  assert.equal(await main(['verify-run', '--run-dir', dir, '--max-gap-min', '1', '--online']), 0);
  const path = file('morning-report.md');
  const edited = readFileSync(path, 'utf8').replace('pass: 1', 'pass: 9');
  writeFileSync(path, edited);
  assert.equal(await audit(), 1);
  assert.equal(readFileSync(path, 'utf8'), edited);
  assert.match(String(log.mock.calls.at(-1)?.arguments[0]), /FAIL.*recount/);
});

test('verify-run checks the dashboard byte for byte but permits older runs without HTML', t => {
  const { dir, finish, file } = fixture(t);
  finish();
  const path = file('morning-report.html');
  assert.equal(verifyRun(dir).ok, true);
  appendFileSync(path, ' ');
  assert.match(verifyRun(dir).summary, /FAIL .*Dashboard mismatch/);
  rmSync(path);
  assert.equal(verifyRun(dir).ok, true);
});

test('verify-run accepts a report written before the three-line lead and still rejects edits', t => {
  const { dir, file, finish } = fixture(t);
  finish();
  const path = file('morning-report.md');
  writeFileSync(path, renderReport(dir, undefined, { lead: false }));
  assert.equal(verifyRun(dir).ok, true);
  writeFileSync(path, readFileSync(path, 'utf8').replace('pass: 1', 'pass: 9'));
  assert.equal(verifyRun(dir).ok, false);
});

test('six hours requires continuous activity, with exact gap threshold allowed', t => {
  const { dir, finish, done } = fixture(t, 6 * 3_600_000);
  const beats = Array.from({ length: 23 }, (_, i) => ({ action: 'heartbeat', ts: new Date((i + 1) * 900_000).toISOString() }));
  finish([done, ...beats]);
  const official = verifyRun(dir, { official: true });
  assert.ok(official.ok, official.summary);
  assert.match(official.summary, /span: 21600000 ms; largest gap: 900000 ms/);
  assert.equal(verifyRun(dir, { maxGapMin: 14 }).ok, false);
  const idle = fixture(t, 1_800_001);
  idle.finish([idle.done, { action: 'resumed', ts: new Date(500_000).toISOString() }, ...beats.slice(0, 1)]);
  assert.match(verifyRun(idle.dir).summary, /^FAIL.*largest gap: 900001 ms/);
});

function heartbeat(ms: number) {
  return { action: 'heartbeat', ts: new Date(ms).toISOString() };
}

test('verify-run reports a 3 ms clock step in ledger order', t => {
  const { dir, finish, done } = fixture(t);
  finish([heartbeat(3), done]);
  assert.match(verifyRun(dir).summary, /^PASS.*clock regressions: 1 \(max 3 ms\)/);
});

test('clock steps are measured between consecutive work events up to 2000 ms inclusive', t => {
  const { dir, finish, done } = fixture(t);
  finish([heartbeat(2003), heartbeat(3), done]);
  assert.match(verifyRun(dir).summary, /^PASS.*clock regressions: 2 \(max 2000 ms\)/);
});

test('verify-run identifies the shift timing failure and seq for a 5 s regression', t => {
  const { dir, finish, done } = fixture(t);
  finish([heartbeat(5000), done]);
  assert.equal(verifyRun(dir).summary, 'FAIL verify-run: shift timing: clock regression of 5000 ms at seq 3');
});

for (const [ms, reason] of [[-1, 'before manifest start'], [5001, 'after manifest end']] as const) {
  test(`verify-run rejects work ${reason} even by 1 ms`, t => {
    const { dir, finish, done } = fixture(t);
    finish([heartbeat(ms), done]);
    assert.equal(verifyRun(dir).summary, `FAIL verify-run: shift timing: work event ${reason} at seq 2`);
  });
}

for (const field of ['startedAt', 'endedAt', 'invalid', 'reversed']) {
  test(`attempt timestamps: reject ${field}`, t => {
    const { dir, attempt, finish } = fixture(t);
    if (field === 'invalid') attempt.endedAt = '2025-02-30T00:00:00.000Z';
    else if (field === 'reversed') attempt.startedAt = new Date(6000).toISOString();
    else Reflect.deleteProperty(attempt, field);
    finish();
    assert.match(verifyRun(dir).summary, /^FAIL.*attempts/);
  });
}

test('first corrupt seq precedes malformed JSON and manifest mismatch', t => {
  const { dir, file, attempt, finish } = fixture(t);
  finish();
  const path = file('attempts.jsonl');
  appendLine(path, attempt);
  appendLine(path, { ...attempt, testId: 'third' });
  writeFileSync(path, readFileSync(path, 'utf8').replace('third', 'edited') + '{\n');
  writeRunJson(file('manifest.json'), {});
  assert.equal(verifyRun(dir).summary, 'FAIL attempts.jsonl hash chain broken at seq 3');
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

test('audit accepts reports scrubbed with a short value at creation time', t => {
  const { dir, finish } = fixture(t);
  finish();
  process.env.REPORT_SECRET = 'sample';
  t.after(() => { delete process.env.REPORT_SECRET; });
  assert.ok(buildReport(dir).includes('[REDACTED]'));
  assert.ok(verifyRun(dir).ok);
});

test('redaction scans directory and file names and contents, ignoring short env values', t => {
  const { dir, file, finish } = fixture(t);
  finish();
  process.env.AUDIT_KEY = 'example8';
  process.env.AUDIT_SECRET = 'sample';
  t.after(() => { delete process.env.AUDIT_KEY; delete process.env.AUDIT_SECRET; });
  assert.ok(verifyRun(dir).ok);
  for (const value of ['example8', 'gho_' + 'example']) {
    mkdirSync(file(value));
    assert.match(verifyRun(dir).summary, /^FAIL.*safety/);
    rmSync(file(value), { recursive: true });
    writeFileSync(file(value), '');
    assert.match(verifyRun(dir).summary, /^FAIL.*safety/);
    rmSync(file(value));
    writeFileSync(file('notes'), value);
    assert.match(verifyRun(dir).summary, /^FAIL.*safety/);
    rmSync(file('notes'));
  }
});

for (const mode of ['ok', 'candidate', 'effect', 'missing', 'gate', 'opened']) {
  test(`publication evidence: ${mode}`, async t => {
    const { dir, file, finish, done, effect } = fixture(t);
    const sha = 'b'.repeat(40);
    const key = effectKey('task', 'pr', sha);
    const url = 'https://github.com/example/project/pull/1';
    const receipt = appendLine(file('receipts.jsonl'), { taskId: 'task', receiptId: 'id', change: { candidateSha: sha },
      sonar: { gate: mode === 'gate' ? 'fail' : 'pass' } });
    mkdirSync(file('receipts'));
    writeRunJson(file('receipts/task.json'), receipt);
    if (mode !== 'missing') effect.effectKey = key;
    const fields = { url, receiptId: 'id', ts: done.ts, candidateSha: sha, effectKey: key };
    const opened = { ...fields, action: 'pr_opened', candidateSha: mode === 'opened' ? 'c'.repeat(40) : sha };
    finish([done, opened, { ...fields, action: 'publication_finished', state: 'READY_FOR_REVIEW',
      candidateSha: mode === 'candidate' ? 'c'.repeat(40) : sha, effectKey: mode === 'effect' ? 'other' : key }]);
    const result = verifyRun(dir);
    assert.equal(result.ok, mode === 'ok', result.summary);
    if (mode !== 'ok') return;
    assert.ok(result.heads);
    assert.equal(result.heads.size, 1);
    assert.ok(await verifyHeads(result.heads, async (...args) => {
      assert.deepEqual(args, ['pr', 'view', url, '--json', 'headRefOid']);
      return JSON.stringify({ headRefOid: sha });
    }));
    assert.equal(await verifyHeads(result.heads, async () => '{}'), false);
    assert.equal(await verifyHeads(result.heads, async () => { throw new Error('offline'); }), false);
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

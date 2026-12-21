import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { appendLine, runKey } from '../src/ledger.ts';
import { loadManifest } from '../src/manifest.ts';
import { buildReport } from '../src/report.ts';

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'report-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ expectedVerdicts: loadManifest() }));
  function attempt(testId: string, seed: number, outcome: string, completed = true) {
    const order = outcome === 'error' ? null : 0;
    const key = runKey('abc', testId, seed, order);
    appendLine(join(dir, 'attempts.jsonl'), { testId, seed, outcome, commit: 'abc', order,
      runKey: key, outputTail: outcome === 'error' ? 'Timeout' : '' });
    if (completed) appendLine(join(dir, 'events.jsonl'), {
      action: 'attempt_done', ts: new Date(0).toISOString(), runKey: key });
    return key;
  }
  return { dir, attempt };
}

test('frozen verdicts match; active time excludes the recovery gap and errors do not dilute rates', t => {
  const { dir, attempt } = fixture(t);
  for (const { testId, expectedVerdict } of loadManifest()) {
    attempt(testId, 1, expectedVerdict === 'not_reproduced' ? 'pass' : 'fail');
    attempt(testId, 2, expectedVerdict === 'consistently_failing' ? 'fail' : 'pass');
  }
  attempt(loadManifest()[1]!.testId, 3, 'error');
  for (const [action, ms] of [['shift_started', 0], ['heartbeat', 250], ['shift_stopped', 500],
    ['resumed', 2000], ['shift_finished', 3000]] as const) {
    appendLine(join(dir, 'events.jsonl'), { action, ts: new Date(ms).toISOString() });
  }
  const report = buildReport(dir);
  assert.equal(readFileSync(join(dir, 'morning-report.md'), 'utf8'), report);
  assert.match(report, /UTC: 1970-01-01T00:00:00.000Z/);
  assert.match(report, /IST: 1970-01-01T05:30:00.000\+05:30/);
  assert.match(report, /Active time: 1500 ms/);
  assert.match(report, /Heartbeats: 1/);
  assert.match(report, /intermittent \| 1 \| 1 \| 1 \| 1 \| 50.00%/);
  assert.match(report, /\nMATCH\n/);
  assert.match(report, /seed 3: Timeout/);
  assert.match(report, /Pending approvals\n\nNone\./);
  assert.ok(report.endsWith('Counts reconcile with a fresh recount of the ledger.\n'));
});

test('report compares against the saved snapshot and identifies both sides of an event gap', t => {
  const { dir, attempt } = fixture(t);
  const testId = loadManifest()[0]!.testId;
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify({
    expectedVerdicts: [{ testId, expectedVerdict: 'consistently_failing' }],
  }));
  const key = attempt(testId, 1, 'fail', false);
  appendLine(join(dir, 'events.jsonl'), { action: 'attempt_done', ts: new Date().toISOString(), runKey: 'orphan' });
  const report = buildReport(dir);
  assert.match(report, /\nMATCH\n/);
  assert.ok(report.includes(`attempt without attempt_done: ${key}`));
  assert.match(report, /attempt_done without attempt: orphan/);
  assert.doesNotMatch(report, /Counts reconcile/);
});

test('only work events delimit the longest gap', t => {
  const { dir, attempt } = fixture(t);
  const id = loadManifest()[0]!.testId;
  attempt(id, 1, 'pass');
  const key = attempt(id, 2, 'pass', false);
  appendLine(join(dir, 'events.jsonl'), { action: 'heartbeat', ts: new Date(500).toISOString() });
  appendLine(join(dir, 'events.jsonl'), { action: 'attempt_done', runKey: key, ts: new Date(1500).toISOString() });
  assert.match(buildReport(dir), /Longest gap between work events: 1500 ms/);
});

test('reporter prose cannot inject Markdown or replace ledger counts', t => {
  const { dir, attempt } = fixture(t);
  attempt(loadManifest()[0]!.testId, 1, 'pass');
  for (const summary of ['Attempts run: 999', 'Good.\n## Verdicts', '[link](example)', 'a'.repeat(241)]) {
    appendLine(join(dir, 'events.jsonl'), { action: 'report_summary', ts: new Date().toISOString(), summary });
    const report = buildReport(dir);
    assert.match(report, /Attempts run: 1 \(pass: 1, fail: 0, error: 0\)/);
    assert.doesNotMatch(report, /Reporter note/);
  }
});

test('report counts duplicate DONE keys and summarizes verification and drafts', t => {
  const { dir } = fixture(t);
  const events = join(dir, 'events.jsonl');
  const fields = { testId: 'sample', attempt: 1, ts: new Date(0).toISOString() };
  appendLine(events, { ...fields, action: 'verification_finished', verdict: 'REPLAY_OK',
    result: { evidence: { replay: [{ seed: 8, outcome: 'pass' }], missProbability: 0.25 } } });
  appendLine(events, { ...fields, action: 'publication_finished', state: 'SONAR_PENDING', url: 'draft/1', candidateSha: 'abc' });
  assert.match(buildReport(dir), /Duplicate effects: 0/);
  for (const phase of ['INTENT', 'DONE', 'RECONCILED', 'DONE', 'DONE']) {
    appendLine(join(dir, 'effects.jsonl'), { effectKey: 'one', phase });
  }
  const report = buildReport(dir);
  assert.match(report, /Duplicate effects: 1/);
  assert.match(report, /Pending approvals\n\n- draft\/1 · sample · abc · UNVERIFIED/);
  assert.match(report, /Verification\n\n- sample: replay seeds: 8; passes: 1\/1; missProbability: 0.25; REPLAY_OK; final: SONAR_PENDING/);
});

test('morning report opens with an honest lead on fixes, failures and human review', t => {
  const { dir, attempt } = fixture(t);
  const id = loadManifest()[0]!.testId;
  attempt(id, 1, 'fail');
  attempt(id, 2, 'error');
  const events = join(dir, 'events.jsonl');
  const fields = { testId: 'sample', attempt: 1, ts: new Date(0).toISOString() };
  appendLine(events, { ...fields, action: 'fix_finished', state: 'PATCHED' });
  appendLine(events, { ...fields, action: 'verification_finished', verdict: 'REPLAY_OK',
    result: { evidence: { replay: [{ seed: 8, outcome: 'pass' }], missProbability: 0.25 } } });
  appendLine(events, { ...fields, action: 'publication_finished', state: 'NEEDS_REVIEW',
    url: 'https://github.com/o/r/pull/1', candidateSha: 'abc', verification: 'VERIFIED' });
  const report = buildReport(dir);
  assert.match(report, /^# Morning report\n\n- Fixed: 1 test\(s\) verified by replay; 1 draft PR\(s\) opened\.\n/);
  assert.match(report, /\n- Failed: 1 failed attempt\(s\) and 1 error\(s\); \d+ test\(s\) still intermittent or consistently failing; 0 fixer run\(s\) without a verified patch\.\n/);
  assert.match(report, /\n- Needs a human: 1 test\(s\) awaiting review; 1 draft PR\(s\) to review and merge \(nothing is auto-merged\)\.\n/);
});

test('offline dashboard shares the lead, timelines, evidence and recorded usage without unsafe markup', t => {
  const { dir, attempt } = fixture(t);
  const id = '<script>"&';
  const fields = { testId: id, attempt: 1, ts: new Date(0).toISOString() };
  const event = (action: string, extra = {}) => appendLine(join(dir, 'events.jsonl'), { ...fields, action, ...extra });
  event('shift_started');
  attempt(id, 1, 'pass');
  attempt(id, 2, 'fail');
  event('stale_lock_recovered');
  event('resumed', { ts: new Date(1000).toISOString() });
  event('fix_finished', { state: 'PATCHED', guardRule: '/tmp/private', effectiveModel: 'M&1',
    usage: { input_tokens: 20, cached_input_tokens: 12, output_tokens: 3, estimated_cost_usd: 0.05 } });
  event('verification_finished', { verdict: 'REPLAY_OK' });
  appendLine(join(dir, 'receipts.jsonl'), { receiptId: 'abc', taskId: 'safe-task' });
  event('publication_finished', { receiptId: 'abc', gate: 'fail', state: 'SONAR_REPAIR', url: 'https://github.com/o/r/pull/1' });
  event('fix_finished', { attempt: 2, state: 'NEEDS_REVIEW', effectiveModel: 'D:\\work\\private', usage: { total_tokens: 7 } });
  buildReport(dir);
  const page = readFileSync(join(dir, 'morning-report.html'), 'utf8');
  for (const text of ['prefers-color-scheme', 'Models propose; code and execution decide.', 'Fixed', 'Failed', 'Needs a human',
    'Night timeline', 'Hunt started', 'First flake', '05:30:00', 'guard:', 'REPLAY_OK', 'gap: 1000 ms', 'SONAR_REPAIR',
    'SonarQube gate: fail', 'Per-test', '50.00%', 'href="receipts/safe-task.md"', 'href="https://github.com/o/r/pull/1"',
    'Tirion usage', 'M&amp;1', '>23<', '>30 (2 of 2)', '0.05', 'Last ledger hash', 'Counts reconcile', 'Duplicate effects: 0',
    '&lt;script&gt;&quot;&amp;']) assert.ok(page.includes(text), text);
  assert.doesNotMatch(page, /<script|private|src=|@import/i);
});

test('dashboard shows interruptions and failed publication without inventing usage or trusting links', t => {
  const { dir, attempt } = fixture(t);
  const testId = 'sample';
  attempt(testId, 1, 'pass');
  const fields = { testId, attempt: 1, ts: new Date(0).toISOString() };
  const events = join(dir, 'events.jsonl');
  appendLine(events, { ...fields, action: 'fix_finished', state: 'INTERRUPTED', usage: null });
  appendLine(join(dir, 'receipts.jsonl'), { receiptId: 'id', taskId: '../outside' });
  appendLine(events, { ...fields, action: 'publication_finished', receiptId: 'id', url: 'javascript:alert(1)' });
  appendLine(events, { ...fields, action: 'publish_failed', state: 'WAITING_EXTERNAL' });
  buildReport(dir);
  const page = readFileSync(join(dir, 'morning-report.html'), 'utf8');
  assert.match(page, /Fix 1 · sample · INTERRUPTED/);
  assert.match(page, /Publication · sample · WAITING_EXTERNAL · SonarQube gate: not recorded/);
  assert.match(page, /Total recorded<\/th><td>—<\/td><td>—<\/td>/);
  assert.match(page, /Last ledger event/);
  assert.doesNotMatch(page, /href=|javascript:|outside/);
});

test('dashboard uses the report summary timestamp and is independent of current secrets', t => {
  const { dir, attempt } = fixture(t);
  const testId = 'stable-fixture-name';
  attempt(testId, 1, 'pass');
  const events = join(dir, 'events.jsonl');
  appendLine(events, { action: 'report_summary', ts: new Date(1000).toISOString(), summary: 'Done.' });
  appendLine(events, { action: 'heartbeat', ts: new Date(2000).toISOString() });
  const render = () => {
    buildReport(dir);
    return readFileSync(join(dir, 'morning-report.html'), 'utf8');
  };
  const page = render();
  assert.match(page, /05:30:01[^<]*<\/time><span>Report summary recorded/);
  const previous = process.env.DASHBOARD_TEST_SECRET;
  t.after(() => {
    if (previous === undefined) delete process.env.DASHBOARD_TEST_SECRET;
    else process.env.DASHBOARD_TEST_SECRET = previous;
  });
  process.env.DASHBOARD_TEST_SECRET = testId;
  assert.equal(render(), page);
});

test('missing tests, error-only evidence and duplicate keys are visible', t => {
  const { dir, attempt } = fixture(t);
  const id = loadManifest()[0]!.testId;
  attempt(id, 1, 'error');
  attempt(id, 1, 'error');
  const report = buildReport(dir);
  assert.match(report, /Attempts run: 1 /);
  assert.match(report, /expected not_reproduced, observed error/);
  assert.match(report, /no attempts/);
  assert.match(report, /N\/A/);
  assert.doesNotMatch(report, /MATCH|Counts reconcile/);
  assert.match(report, /Ledger mismatch: 1 duplicate runKeys/);
});

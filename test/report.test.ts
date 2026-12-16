import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { appendLine, runKey } from '../src/ledger.ts';
import { loadManifest } from '../src/manifest.ts';
import { buildReport } from '../src/report.ts';

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'report-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  function attempt(testId: string, seed: number, outcome: string) {
    const order = outcome === 'error' ? null : 0;
    appendLine(join(dir, 'attempts.jsonl'), { testId, seed, outcome, commit: 'abc', order,
      runKey: runKey('abc', testId, seed, order), outputTail: outcome === 'error' ? 'Timeout' : '' });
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

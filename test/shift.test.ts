import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { main } from '../src/cli.ts';
import { appendLine, loadLines, runKey, verifyChain } from '../src/ledger.ts';
import { loadManifest } from '../src/manifest.ts';
import { runShift } from '../src/shift.ts';

function temp(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'hunter-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('three seeds in manifest order, then resume with no repeated work', async t => {
  const dir = temp(t);
  const args = ['--run-dir', dir];
  assert.equal(await main(['run', ...args, '--minutes', '1', '--max-seed', '3']), 0);
  const read = (name: string) => readFileSync(join(dir, name), 'utf8');
  const original = read('manifest.json');
  const manifest = JSON.parse(original);
  assert.equal(Date.parse(manifest.startUtc), Date.parse(manifest.startIst));
  assert.equal(manifest.node, process.version);
  assert.equal(manifest.platform, process.platform);
  assert.match(manifest.commit, /^[a-f0-9]{40,64}$/);
  const attempts = read('attempts.jsonl');
  const { records } = loadLines(join(dir, 'attempts.jsonl'));
  assert.ok(verifyChain(records).ok);
  assert.deepEqual(records.map(r => [r.seed, r.testId]), [1, 2, 3].flatMap(seed =>
    loadManifest().map(entry => [seed, entry.testId])));
  assert.equal(new Set(records.map(r => r.runKey)).size, 21);
  for (const row of records) {
    assert.equal(row.commit, manifest.commit);
    assert.equal(row.runKey, runKey(manifest.commit, String(row.testId), Number(row.seed), Number(row.order)));
    if (String(row.testId).includes('#checkout')) assert.equal(row.order, row.outcome === 'fail' ? 0 : 1);
  }
  appendFileSync(join(dir, 'events.jsonl'), '{');
  assert.equal(await main(['resume', ...args]), 0);
  assert.equal(read('attempts.jsonl'), attempts);
  assert.equal(read('manifest.json'), original);
  const events = loadLines(join(dir, 'events.jsonl')).records;
  assert.ok(verifyChain(events).ok);
  assert.deepEqual(events.map(e => e.action), ['shift_started', ...Array(21).fill('attempt_done'),
    'shift_finished', 'resumed', 'shift_finished']);
  const report = read('morning-report.md');
  assert.match(report, /Attempts run: 21/);
  for (const outcome of ['pass', 'fail', 'error']) {
    assert.ok(report.includes(`${outcome}: ${records.filter(r => r.outcome === outcome).length}`));
  }
  assert.match(report, /resumed at/);
  assert.match(report, /Counts reconcile/);
  const log = t.mock.method(console, 'log', () => {});
  assert.equal(await main(['report', ...args]), 0);
  assert.deepEqual(log.mock.calls[0]?.arguments, [report]);

  // Recover from a crash between the two records of the first file.
  const partial = temp(t);
  const ledger = join(partial, 'attempts.jsonl');
  appendLine(ledger, records[0]!);
  appendFileSync(ledger, '{');
  await runShift({ runDir: partial, minutes: 1, maxSeed: 1, heartbeatSec: 120 });
  const recovered = loadLines(ledger);
  assert.equal(recovered.droppedTail, false);
  assert.deepEqual(recovered.records.map(r => r.runKey), records.slice(0, 7).map(r => r.runKey));
});

test('a stop during the first file finishes both tests and separates heartbeat events', async t => {
  const runDir = temp(t);
  let sent = false;
  const timer = setInterval(() => {
    if (!sent && loadLines(join(runDir, 'events.jsonl')).records.some(e => e.action === 'heartbeat')) {
      sent = true;
      process.emit('SIGINT');
    }
  }, 5);
  t.after(() => clearInterval(timer));
  await runShift({ runDir, minutes: 1, heartbeatSec: 0.01, maxSeed: 1 });
  const events = loadLines(join(runDir, 'events.jsonl')).records;
  assert.equal(events.at(-1)?.action, 'shift_stopped');
  assert.equal(events.filter(e => e.action === 'attempt_done').length, 2);
  assert.ok(events.some(e => e.action === 'heartbeat' && !e.runKey));
});

test('elapsed budget stops new work', async t => {
  let time = 0;
  const report = await runShift({ runDir: temp(t), minutes: 1, heartbeatSec: 1, now: () => time += 60_000 });
  assert.match(report, /Attempts run: 0/);
});

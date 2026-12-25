import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { main } from '../src/cli.ts';
import { overview, overviewCommand } from '../src/overview.ts';

const root = join(import.meta.dirname, '..');

test('the dashboard lists audited repairs, and never a repair from a run that fails its audit', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'overview-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const name of ['blind-repair-faker-optional-2026-12-25', 'blind-repair-node-cron-daemon-2026-12-25']) {
    cpSync(join(root, 'runs-v2', name), join(dir, 'runs', name), { recursive: true });
  }
  mkdirSync(join(dir, 'runs/<b>broken'.replace(/[<>]/g, '&')), { recursive: true });
  writeFileSync(join(dir, 'runs/&b&broken/manifest.json'), '{');
  const { runs, repairs, page } = overview(dir, 'runs');
  assert.deepEqual([runs, repairs], [3, 2]);
  for (const text of ['2 of 3 pass their audit', '2, covering 2 different tests', '135 passed, across all', '$0.12 at list prices, recorded for 1 of 2', '7 of 60', 'failed 1 of 12',
    'above 2.8%', 'pytest in Docker', '&amp;b&amp;broken']) assert.ok(page.includes(text), text);
  assert.ok(!/<script|https?:/.test(page));
  const events = join(dir, 'runs/blind-repair-faker-optional-2026-12-25/events.jsonl');
  writeFileSync(events, readFileSync(events, 'utf8').replace('"outcome":"pass"', '"outcome":"fail"'));
  assert.equal(overview(dir, 'runs').repairs, 1);
  assert.throws(() => overviewCommand(dir, []), RangeError);
  assert.equal(await main(['dashboard', 'runs-v2', '--out', join(dir, 'all.html')]), 0);
  assert.match(readFileSync(join(dir, 'all.html'), 'utf8'), /All runs/);
});

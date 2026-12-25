import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { main } from '../src/cli.ts';
import { passportCommand, passports } from '../src/passport.ts';

const run = 'runs-v2/blind-repair-node-cron-daemon-2026-12-25';
const root = join(import.meta.dirname, '..');

test('a passport repeats what the ledgers prove, checks its patch, and detects edits', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'passport-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  cpSync(join(root, run), join(dir, 'run'), { recursive: true });
  const [passport] = passports(join(dir, 'run'));
  assert.deepEqual([passport!.observed.failures, passport!.observed.runs, passport!.proof.baseFailedAgain, passport!.proof.baseRuns,
    passport!.proof.patchedPassed, passport!.proof.patchedFailed, passport!.agent.calls], [12, 40, 6, 7, 27, 0, 1]);
  // This run predates cost and shell sandbox records, so both stay unknown.
  assert.deepEqual([passport!.patch.text, passport!.agent.estimatedCostUsd, passport!.agent.shellSandboxed, passport!.testsRanIn], [null, null, null, 'host']);
  const args = ['--run-dir', 'run', '--patch', 'run/tirion.patch'];
  assert.equal(passportCommand(dir, [...args, '--out', 'passport.json']), 0);
  assert.throws(() => passportCommand(dir, [...args, '--out', 'passport.json']), /EEXIST/);
  assert.equal(passportCommand(dir, [...args, '--check', 'passport.json']), 0);
  assert.match(JSON.parse(readFileSync(join(dir, 'passport.json'), 'utf8'))[0].patch.text, /useFakeTimers/);
  writeFileSync(join(dir, 'passport.json'), readFileSync(join(dir, 'passport.json'), 'utf8').replace('"patchedPassed": 27', '"patchedPassed": 99'));
  assert.equal(passportCommand(dir, [...args, '--check', 'passport.json']), 1);
  assert.throws(() => passports(join(dir, 'run'), 'another patch'), /does not match/);
  assert.throws(() => passportCommand(dir, []), RangeError);
  const events = join(dir, 'run/events.jsonl');
  writeFileSync(events, readFileSync(events, 'utf8').replace('"outcome":"pass"', '"outcome":"fail"'));
  assert.throws(() => passports(join(dir, 'run')), /fails its audit/);
  assert.equal(await main(['passport', '--run-dir', join(root, run)]), 0);
});

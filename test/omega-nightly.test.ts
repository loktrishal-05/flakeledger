import assert from 'node:assert/strict';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { nightly } from '../scripts/omega-nightly.ts';

function setup(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'omega-nightly-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, 'runs/nightly');
  const output: string[] = [];
  const calls: string[][] = [];
  const tick = (now: Date, ...args: string[]) => nightly(args, {
    root, now, print: (line: string) => output.push(line),
    run: args => { calls.push(args); return 0; },
  });
  return { root, dir, output, calls, tick };
}

test('preflight records not_due, first late tick runs once, next local night resumes without drift', t => {
  const { dir, calls, tick } = setup(t);
  tick(new Date(2026, 2, 7, 21, 59));
  assert.deepEqual(calls, []);
  tick(new Date(2026, 2, 7, 22, 8), '--minutes', '45');
  assert.deepEqual(calls, [['bin/flakeledger.ts', 'run', '--run-dir', 'runs/nightly', '--minutes', '45']]);
  writeFileSync(join(dir, 'manifest.json'), '{}');
  tick(new Date(2026, 2, 7, 22, 23));
  tick(new Date(2026, 2, 8, 21, 59));
  tick(new Date(2026, 2, 8, 22));
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1], ['bin/flakeledger.ts', 'resume', '--run-dir', 'runs/nightly']);
  const lines = readFileSync(join(dir, 'omega-schedule.jsonl'), 'utf8').trim().split('\n');
  assert.deepEqual(lines.map(line => JSON.parse(line).reason),
    ['not_due', 'interval_elapsed', 'not_due', 'not_due', 'interval_elapsed']);
});

test('dry-run prints the due decision and exact fresh command without writing or launching', t => {
  const { dir, output, calls, tick } = setup(t);
  tick(new Date(2026, 1, 1, 0), '--dry-run', '--at', '00:00');
  assert.equal(JSON.parse(output[0]!).due, true);
  assert.equal(output[1], 'node bin/flakeledger.ts run --run-dir runs/nightly --minutes 360');
  assert.equal(existsSync(dir), false);
  assert.equal(existsSync(`${dir}.claims`), false);
  assert.deepEqual(calls, []);
});

test('empty directory selects run', t => {
  const { dir, calls, tick } = setup(t);
  mkdirSync(dir, { recursive: true });
  tick(new Date(2026, 0, 1, 22));
  assert.equal(calls[0]?.[1], 'run');
});

test('existing manifest selects resume and respects explicit minutes', t => {
  const { dir, calls, tick } = setup(t);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'manifest.json'), '{}');
  tick(new Date(2026, 0, 1, 9, 15), '--at', '09:05', '--minutes', '30');
  assert.deepEqual(calls, [['bin/flakeledger.ts', 'resume', '--run-dir', 'runs/nightly', '--minutes', '30']]);
});

test('timer entries preserve options and never trigger a shift', t => {
  const { output, calls, tick } = setup(t);
  tick(new Date(), '--print-timer', '--run-dir', 'runs/custom', '--at', '20:30', '--minutes', '60');
  assert.match(output[0]!, /schtasks .*\/SC MINUTE \/MO 15/);
  assert.match(output[1]!, /^\*\/15 \* \* \* \*/);
  for (const line of output) assert.ok(line.includes('--at 20:30 --run-dir runs/custom --minutes 60'));
  assert.deepEqual(calls, []);
});

test('rejects invalid times, budgets and escaping paths before writing', t => {
  const { tick, dir } = setup(t);
  for (const at of ['9:00', '24:00', '22:60']) assert.throws(() => tick(new Date(), '--at', at), RangeError);
  for (const path of ['runs/a&b', 'runs/a%HOME%', 'runs/a b', 'runs/a;cmd']) {
    assert.throws(() => tick(new Date(), '--print-timer', '--run-dir', path), RangeError);
  }
  assert.throws(() => tick(new Date(), '--minutes', '0'), RangeError);
  assert.throws(() => tick(new Date(), '--run-dir', '../outside'), RangeError);
  assert.equal(existsSync(dir), false);
});

test('23:45 poll catches 23:50 at midnight and keeps the previous date claimed', t => {
  const { tick, calls } = setup(t);
  const poll = (day: number, h: number, m: number) => tick(new Date(2026, 0, day, h, m), '--at', '23:50');
  poll(1, 23, 45);
  assert.equal(calls.length, 0);
  poll(2, 0, 0);
  poll(2, 0, 15);
  assert.equal(calls.length, 1);
  poll(3, 5, 50); // Missed overnight polls, exactly six hours late.
  assert.equal(calls.length, 2);
  poll(4, 5, 51);
  assert.equal(calls.length, 2);
});

test('exclusive claim wins even when two invocations both see due', t => {
  const { root, tick, calls, output } = setup(t);
  const now = new Date(2026, 0, 1, 22);
  nightly([], { root, now, print: line => {
    assert.equal(JSON.parse(line).due, true);
    tick(now); // Interleave the competitor between the first check and exclusive create.
  }, run: () => assert.fail('lost race must not launch') });
  assert.equal(JSON.parse(output[0]!).due, true);
  assert.equal(calls.length, 1);
});

test('child failure retains claim even if the decision log is torn', t => {
  const { root, dir, tick, calls } = setup(t);
  const now = new Date(2026, 0, 1, 22);
  assert.equal(nightly([], { root, now, print: () => {}, run: () => 17 }), 17);
  const file = join(dir, 'omega-schedule.jsonl');
  writeFileSync(file, '{"due":tr');
  tick(now);
  assert.deepEqual(calls, []);
  assert.ok(readFileSync(file, 'utf8').startsWith('{"due":tr\n'));
  tick(new Date(2026, 0, 2, 22));
  assert.equal(calls.length, 1);
});

test('last complete claim survives a malformed tail without a marker', t => {
  const { dir, tick, calls } = setup(t);
  const now = new Date(2026, 0, 1, 22);
  tick(now);
  rmSync(`${dir}.claims`, { recursive: true });
  const file = join(dir, 'omega-schedule.jsonl');
  appendFileSync(file, '{"due":');
  tick(now);
  assert.equal(calls.length, 1);
  const lines = readFileSync(file, 'utf8').trim().split('\n');
  assert.equal(lines[1], '{"due":');
  assert.equal(JSON.parse(lines[2]!).due, false);
});

for (const field of ['baseCommit', 'commit']) {
  test(`changed ${field} rolls over once, preserving the original ledger`, t => {
    const { root, dir, calls } = setup(t);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ [field]: 'old' }));
    const log = 'omega-schedule.jsonl';
    writeFileSync(join(dir, log), 'original\n');
    const head = '123456789abcdef';
    const poll = (day: number) => nightly([], { root, now: new Date(2026, 0, day, 22),
      getHead: () => head, print: () => {}, run: args => { calls.push(args); return 0; } });
    poll(1);
    const fresh = `${dir}-12345678`;
    assert.equal(JSON.parse(readFileSync(join(fresh, log), 'utf8')).rollover.head, head);
    writeFileSync(join(fresh, 'manifest.json'), JSON.stringify({ commit: head }));
    poll(2);
    assert.deepEqual(calls.map(args => [args[1], args[3]]), [
      ['run', 'runs/nightly-12345678'], ['resume', 'runs/nightly-12345678'],
    ]);
    assert.equal(readFileSync(join(dir, log), 'utf8'), 'original\n');
  });
}

test('DST gap advances to 03:30 and the repeated fall hour launches only once', t => {
  const original = process.env.TZ;
  t.after(() => {
    if (original === undefined) delete process.env.TZ;
    else process.env.TZ = original;
  });
  process.env.TZ = 'America/New_York';
  const { tick, calls } = setup(t);
  tick(new Date('2026-03-08T07:15:00Z'), '--at', '02:30');
  assert.equal(calls.length, 0);
  tick(new Date('2026-03-08T07:30:00Z'), '--at', '02:30');
  assert.equal(calls.length, 1);
  tick(new Date('2026-11-01T05:30:00Z'), '--at', '01:30');
  tick(new Date('2026-11-01T06:30:00Z'), '--at', '01:30');
  assert.equal(calls.length, 2);
});

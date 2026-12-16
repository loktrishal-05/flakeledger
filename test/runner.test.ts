import assert from 'node:assert/strict';
import test from 'node:test';
import { loadManifest } from '../src/manifest.ts';
import reporter from '../src/reporter.ts';
import { parseReports, runFile } from '../src/runner.ts';

const manifest = loadManifest();
const files = [...new Set(manifest.map(entry => entry.testId.split('#')[0]!))];

async function attempt(file: string, seed: number) {
  const results = await runFile({ file, seed, timeoutMs: 10_000 });
  const entries = manifest.filter(entry => entry.testId.startsWith(`${file}#`));
  assert.deepEqual(results.map(result => result.testId), entries.map(entry => entry.testId));
  for (const result of results) {
    assert.notEqual(result.outcome, 'error', `${result.testId} seed ${seed}: ${result.outputTail}`);
    assert.equal(result.seed, seed);
    if (result.testId.endsWith('#checkout includes the product price')) {
      assert.equal(result.order, result.outcome === 'fail' ? 0 : 1);
    }
    assert.equal(new Date(result.startedAt).toISOString(), result.startedAt);
    assert.equal(new Date(result.endedAt).toISOString(), result.endedAt);
    assert.equal(result.durationMs, Date.parse(result.endedAt) - Date.parse(result.startedAt));
    assert.ok(result.durationMs >= 0);
    assert.ok(Buffer.byteLength(result.outputTail) <= 2048);
    if (result.outcome === 'fail') assert.ok(result.outputTail.length);
  }
  return results.map(result => result.outcome);
}

test('each flaky file replays the same outcomes under the same seed', async () => {
  for (const file of files.filter(file => file.startsWith('fixture/flaky/'))) {
    assert.deepEqual(await attempt(file, 7), await attempt(file, 7), file);
  }
});

for (const file of files) {
  test(`${file} matches the frozen verdicts over seeds 1..20`, async (t) => {
    const entries = manifest.filter(entry => entry.testId.startsWith(`${file}#`));
    const runs = [];
    for (let seed = 1; seed <= 20; seed++) runs.push(await attempt(file, seed));
    for (const [index, entry] of entries.entries()) {
      const failures: number[] = runs.flatMap((run, i) => run[index] === 'fail' ? [i + 1] : []);
      t.diagnostic(`${entry.testId}: failing seeds [${failures.join(', ')}]`);
      const verdict: string = failures.length === 0 ? 'not_reproduced'
        : failures.length === runs.length ? 'consistently_failing' : 'intermittent';
      assert.equal(verdict, entry.expectedVerdict);
    }
  });
}

test('a synchronous spawn exception returns timestamped errors for all expected tests', async () => {
  const file = 'fixture/flaky/order.test.ts';
  // Node rejects an empty executable synchronously, unlike a missing file on most platforms.
  const results = await runFile({ file, seed: 1, timeoutMs: 10_000, execPath: '' });
  assert.deepEqual(results.map(row => row.testId), manifest.map(entry => entry.testId)
    .filter(id => id.startsWith(`${file}#`)));
  for (const result of results) {
    assert.equal(result.outcome, 'error');
    assert.equal(result.order, null);
    assert.match(result.outputTail, /Spawn failed/);
    assert.equal(new Date(result.startedAt).toISOString(), result.startedAt);
    assert.equal(new Date(result.endedAt).toISOString(), result.endedAt);
    assert.equal(result.durationMs, Date.parse(result.endedAt) - Date.parse(result.startedAt));
  }
});

test('reporter overflow marks the whole file as error', async () => {
  const results = await runFile({
    file: 'fixture/flaky/order.test.ts', seed: 1, timeoutMs: 10_000, maxOutputBytes: 8,
  });
  assert.equal(results.length, 2);
  for (const result of results) {
    assert.equal(result.outcome, 'error');
    assert.match(result.outputTail, /stdout exceeded 8 byte limit/);
  }
});

test('a timeout marks every test in the file as error, not fail', async () => {
  const results = await runFile({ file: 'fixture/flaky/order.test.ts', seed: 1, timeoutMs: 1 });
  assert.equal(results.length, 2);
  for (const result of results) {
    assert.equal(result.outcome, 'error');
    assert.match(result.outputTail, /Timeout/);
  }
});

test('reject invalid inventory and attempt inputs before spawning', async () => {
  const entry = manifest[0]!;
  for (const data of [null, [], [null], [entry, entry], [{ ...entry, testId: '../bad#name' }],
    [{ ...entry, class: 'control' }], [{ ...entry, expectedVerdict: 'error' }]]) {
    assert.throws(() => loadManifest(data), /manifest/);
  }
  await assert.rejects(runFile({ file: '--help', seed: 1, timeoutMs: 10 }), /manifest/);
  await assert.rejects(runFile({ file: files[0]!, seed: NaN, timeoutMs: 10 }), RangeError);
});

test('missing results, corrupted records, and crashes are not test failures', () => {
  const ids = ['file#a', 'file#b'];
  const pass = JSON.stringify({ name: 'a', outcome: 'pass', message: '' });
  const second = JSON.stringify({ name: 'b', outcome: 'pass', message: '' });
  assert.deepEqual(parseReports(ids, `${second}\n${pass}`, 0).map(row => row.order), [1, 0]);
  assert.deepEqual(parseReports(ids, pass, 0).map(row => row.outcome), ['pass', 'error']);
  for (const output of ['', 'noise', `${pass}\nnoise`, `${pass}\n${pass}`, '{}']) {
    assert.deepEqual(parseReports(ids, output, 0).map(row => row.outcome), ['error', 'error']);
  }
  for (const code of [1, 2, null]) assert.equal(parseReports(ids, pass, code)[0]?.outcome, 'error');
});

test('reporter ignores diagnostics and skips, preserves UTF-8 tails and flags harness errors', async () => {
  const message = '€'.repeat(1000);
  const data = { name: 'a', details: {} };
  async function* events() {
    yield { type: 'test:start', data };
    yield { type: 'test:pass', data: { ...data, skip: true } };
    yield { type: 'test:pass', data };
    for (const failureType of ['testCodeFailure', 'testTimeoutFailure']) {
      const error = Object.assign(new Error(message), { failureType });
      yield { type: 'test:fail', data: { name: 'b', details: { error } } };
    }
  }
  const lines: string[] = [];
  for await (const line of reporter(events())) lines.push(line);
  assert.equal(lines.length, 3);
  const ids = ['file#a', 'file#b'];
  const results = parseReports(ids, lines.slice(0, 2).join(''), 1);
  assert.deepEqual(results.map(row => row.outcome), ['pass', 'fail']);
  assert.equal(results[1]?.outputTail, '€'.repeat(682));
  const harness = parseReports(ids, lines[0]! + lines[2]!, 1);
  assert.deepEqual(harness.map(row => row.outcome), ['error', 'error']);
  assert.match(harness[1]!.outputTail, /harness failed/);
});

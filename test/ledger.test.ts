import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { appendLine, effectKey, loadLines, runKey, scrub, verifyChain } from '../src/ledger.ts';

function ledger(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'flakeledger-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, 'nested', 'events.jsonl');
}

function digest(text: string) {
  return createHash('sha256').update(text).digest('hex');
}

test('canonical UTF-8 JSONL roundtrips with independent chains per file', t => {
  const path = ledger(t);
  assert.deepEqual(loadLines(path), { records: [], droppedTail: false });
  const first = appendLine(path, { z: [{ b: 'é', a: true }], seq: 9, hash: 'ignored' });
  const zero = '0'.repeat(64);
  const body = `"prevHash":"${zero}","seq":1,"z":[{"a":true,"b":"é"}]`;
  const hash = digest(zero + `{${body}}`);
  assert.equal(readFileSync(path, 'utf8'), `{"hash":"${hash}",${body}}\n`);
  assert.deepEqual(appendLine(ledger(t), { z: [{ a: true, b: 'é' }] }), first);
  const second = appendLine(path, { action: 'done\nnow' });
  assert.equal(second.prevHash, hash);
  const loaded = loadLines(path);
  assert.deepEqual(loaded, { records: [first, second], droppedTail: false });
  assert.deepEqual(verifyChain(loaded.records), { ok: true });
});

test('verification locates edits, gaps, swaps and broken links', t => {
  const path = ledger(t);
  const a = appendLine(path, { n: 1 });
  const b = appendLine(path, { n: 2 });
  const c = appendLine(path, { n: 3 });
  for (const records of [[a, { ...b, n: 7 }, c], [a, c], [a, c, b], [a, { ...b, prevHash: a.prevHash }, c]]) {
    const result = verifyChain(records);
    assert.equal(result.ok, false);
    assert.equal(result.firstBadSeq, 2);
    assert.ok(result.reason);
  }
  writeFileSync(path, JSON.stringify({ ...a, n: 0 }) + '\n');
  assert.throws(() => appendLine(path, {}), /Invalid ledger at line 1/);
});

test('only a damaged final line is discarded, on the next append', t => {
  for (const tail of ['{"seq":', '{}', 'bad json\n']) {
    const path = ledger(t);
    const first = appendLine(path, { text: '雪' });
    appendFileSync(path, tail);
    assert.deepEqual(loadLines(path), { records: [first], droppedTail: true });
    assert.ok(readFileSync(path, 'utf8').endsWith(tail));
    const second = appendLine(path, { text: 'next' });
    const loaded = loadLines(path);
    assert.deepEqual(loaded, { records: [first, second], droppedTail: false });
    assert.equal(verifyChain(loaded.records).ok, true);
  }
});

test('unexpected growth triggers recovery; malformed interior lines are never skipped', t => {
  const path = ledger(t);
  appendLine(path, {});
  appendFileSync(path, '{');
  appendLine(path, {});
  assert.equal(verifyChain(loadLines(path).records).ok, true);
  appendFileSync(path, 'bad\n{}\n');
  assert.throws(() => loadLines(path), /line 3/);
  assert.throws(() => appendLine(path, {}), /line 3/);
});

test('keys hash the three pipe-separated inputs deterministically', () => {
  const key = runKey('abc', 'checkout', 7);
  assert.equal(key, digest('abc|checkout|7'));
  assert.equal(key, runKey('abc', 'checkout', 7));
  assert.notEqual(key, runKey('abc', 'checkout', 8));
  assert.equal(effectKey('task', 'push', 'abc'), digest('task|push|abc'));
});

test('scrub handles literal values, token shapes and both home path styles', () => {
  const home = process.platform === 'win32' ? homedir().toUpperCase() : homedir();
  for (const separator of ['/', '\\']) {
    assert.equal(scrub(home.replaceAll(/[\\/]/g, separator) + '/log', []), '~/log');
  }
  for (const prefix of ['ghp_', 'github_pat_', 'sk-', 'AKIA', 'squ_', 'sqp_']) {
    assert.equal(scrub(prefix + 'fake_123-abc', []), '[REDACTED]');
  }
  assert.equal(scrub('a.b a.b', ['', 'a.b']), '[REDACTED] [REDACTED]');
});

test('append scrubs nested strings before hashing without modifying the input', t => {
  const names = ['FL_TEST_TOKEN', 'FL_TEST_KEY', 'FL_TEST_SECRET'];
  const values = names.map((name, i) => {
    const old = process.env[name];
    t.after(() => {
      if (old === undefined) delete process.env[name];
      else process.env[name] = old;
    });
    return process.env[name] = `sample.value.${i}`;
  });
  const path = ledger(t);
  const input = { logs: [{ values }, homedir()] };
  appendLine(path, input);
  const { records } = loadLines(path);
  assert.deepEqual(records[0]?.logs, [{ values: values.map(() => '[REDACTED]') }, '~']);
  assert.equal(values[0], 'sample.value.0');
  assert.equal(verifyChain(records).ok, true);
});

test('1,000 durable appends take less than three seconds', t => {
  const path = ledger(t);
  const start = performance.now();
  for (let n = 0; n < 1000; n++) appendLine(path, { n });
  const elapsed = performance.now() - start;
  t.diagnostic(`1,000 appends: ${elapsed.toFixed(1)} ms`);
  assert.ok(elapsed < 3000);
  const { records } = loadLines(path);
  assert.equal(records.length, 1000);
  assert.equal(verifyChain(records).ok, true);
});

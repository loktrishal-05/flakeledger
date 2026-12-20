import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { appendLine, canonicalJson, effectKey, loadLines, runKey, scrub, verifyChain } from '../src/ledger.ts';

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
  for (const [records, firstBadSeq, reason] of [
    [[a, { ...b, n: 7 }, c], 2, 'Hash mismatch'],
    [[a, c], 2, 'Unexpected sequence number'],
    [[a, c, b], 2, 'Unexpected sequence number'],
    [[a, { ...b, prevHash: a.prevHash }, c], 2, 'Broken prevHash'],
    [[a, b, { ...c, n: 9 }], 3, 'Hash mismatch'],
    [[a, null], 2, 'Invalid record'],
  ] as const) {
    assert.deepEqual(verifyChain(records), { ok: false, firstBadSeq, reason });
  }
  writeFileSync(path, JSON.stringify({ ...a, n: 0 }) + '\n');
  assert.throws(() => appendLine(path, {}), /Invalid ledger at line 1/);
});

test('append refuses a same-size edit to the cached last record', t => {
  const path = ledger(t);
  appendLine(path, { n: 1 });
  appendLine(path, { n: 2 });
  const original = readFileSync(path, 'utf8');
  const edited = original.replace('"n":2', '"n":9');
  assert.notEqual(edited, original);
  writeFileSync(path, edited);
  assert.throws(() => appendLine(path, {}), /Invalid ledger at line 2: cached tail mismatch/);
  assert.equal(readFileSync(path, 'utf8'), edited);
});

test('a malformed newline-terminated last line is corruption, not a partial write', t => {
  const path = ledger(t);
  appendLine(path, {});
  appendFileSync(path, 'bad json\n');
  const original = readFileSync(path, 'utf8');
  assert.throws(() => loadLines(path), /Invalid ledger JSON at line 2/);
  assert.throws(() => appendLine(path, {}), /Invalid ledger JSON at line 2/);
  assert.equal(readFileSync(path, 'utf8'), original);
});

test('only an unterminated final line is discarded on the next append', t => {
  for (const tail of ['{"seq":', '{}']) {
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

test('keys hash JSON arrays and preserve field boundaries', () => {
  const key = runKey('abc', 'checkout', 7, 0);
  assert.equal(key, digest('["abc","checkout",7,0]'));
  assert.equal(key, runKey('abc', 'checkout', 7, 0));
  assert.notEqual(key, runKey('abc', 'checkout', 8, 0));
  assert.notEqual(key, runKey('abc', 'checkout', 7, 1));
  assert.notEqual(key, runKey('abc', 'checkout', 7, null));
  assert.equal(effectKey('task', 'push', 'abc'), digest('["task","push","abc"]'));
  assert.notEqual(runKey('a|b', 'c', 7, 0), runKey('a', 'b|c', 7, 0));
  assert.notEqual(effectKey('a|b', 'c', 'sha'), effectKey('a', 'b|c', 'sha'));
});

test('scrub handles literal values, token shapes and both home path styles', () => {
  const home = process.platform === 'win32' ? homedir().toUpperCase() : homedir();
  for (const separator of ['/', '\\', '\\\\']) {
    assert.equal(scrub(home.replaceAll(/[\\/]/g, separator) + '/log', []), '~/log');
  }
  for (const prefix of ['ghp_', 'github_pat_', 'AKIA', 'squ_', 'sqp_']) {
    assert.equal(scrub(prefix + 'fake_123-abc', []), '[REDACTED]');
  }
  assert.equal(scrub('a.b a.b', ['', 'a.b']), '[REDACTED] [REDACTED]');
});

test('sk tokens require a word boundary and at least 16 characters', () => {
  const words = 'task-runner risk-based disk-usage';
  assert.equal(scrub(words, []), words);
  const short = 'sk-' + 'x'.repeat(15);
  assert.equal(scrub(short, []), short);
  assert.equal(scrub(`disk-${'x'.repeat(16)}`, []), `disk-${'x'.repeat(16)}`);
  assert.equal(scrub(short + '_', []), '[REDACTED]');
});

test('scrub redacts a JSON-escaped Windows home directory', () => {
  const fake = 'C:\\Users\\Example.Test';
  // The home pattern is compiled at module load, so isolate the fake environment.
  const output = execFileSync(process.execPath, ['--input-type=module', '-e', `
    import { scrub } from './src/ledger.ts';
    process.stdout.write(scrub(process.argv[1], []));
  `, JSON.stringify(fake + '\\log')], {
    env: { ...process.env, HOME: fake, USERPROFILE: fake }, encoding: 'utf8',
  });
  assert.equal(output, JSON.stringify('~\\log'));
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

test('explicit secrets are redacted before hashing and only the redacted line is hashed', t => {
  const secret = randomBytes(24).toString('hex');
  const name = 'FL_LEDGER_TEST_SECRET';
  const old = process.env[name];
  const ambient = `sample.value.${randomBytes(8).toString('hex')}`;
  process.env[name] = ambient;
  t.after(() => {
    if (old === undefined) delete process.env[name];
    else process.env[name] = old;
  });
  const path = ledger(t);
  const bytes = Buffer.from(secret);
  const variants = [secret, bytes.toString('base64'), bytes.toString('base64url'), ambient];
  const input = { note: `value:${secret}`, nested: { list: variants } };
  const entry = appendLine(path, input, undefined, [secret]);
  const raw = readFileSync(path, 'utf8');
  for (const variant of variants) {
    assert.equal(raw.includes(variant), false);
  }
  assert.deepEqual(entry.nested, { list: variants.map(() => '[REDACTED]') });
  const { records } = loadLines(path);
  assert.deepEqual(records, [entry]);
  assert.deepEqual(verifyChain(records), { ok: true });
  const { hash, ...line } = records[0]!;
  assert.equal(hash, digest('0'.repeat(64) + canonicalJson(line)));
  assert.equal(hash, entry.hash);
  assert.equal(verifyChain([{ ...records[0], note: secret }]).ok, false);
  assert.equal(input.note, `value:${secret}`);
});

test('1,000 durable appends preserve the count and chain', t => {
  const path = ledger(t);
  for (let n = 0; n < 1000; n++) appendLine(path, { n });
  const { records } = loadLines(path);
  assert.equal(records.length, 1000);
  assert.equal(verifyChain(records).ok, true);
});

import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import childProcess, { execFileSync } from 'node:child_process';
import { acquireLock } from '../src/run-lock.ts';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { redact } from '../src/security/redact.ts';
import { publicationIssues, scanForPublication, scanStagedDiff } from '../src/security/scan.ts';
import { draftTitle } from '../src/publisher.ts';
import { writeReceipt, type Receipt } from '../src/receipt.ts';

const payload = 'AbCdEfGhIjKlMnOp' + 'QrStUvWxYz012345';
const canary = 'gh' + 'o_' + payload;

test('authorization templates survive but literal suffixes are credentials', () => {
  const template = 'Bearer ${EXAMPLE_TOKEN}';
  for (const value of [template, template + payload]) {
    const input = JSON.stringify({ Authorization: value });
    assert.equal(redact(input) === input, value === template);
  }
});

test('publication scans active runs and excludes repository metadata', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'active-run-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, '.git'));
  writeFileSync(join(dir, '.git', 'index'), Buffer.alloc(8));
  const lock = await acquireLock(dir);
  try {
    assert.deepEqual(scanForPublication([dir]), []);
  } finally {
    lock.release();
  }
  writeFileSync(join(dir, '.lock'), JSON.stringify({ token: payload }));
  writeFileSync(join(dir, 'artifact'), Buffer.alloc(8));
  assert.equal(scanForPublication([dir]).length, 2);
});

function masked(input: string, env = {}) {
  const clean = redact(input, { env });
  assert.notEqual(clean, input);
  assert.ok(clean.includes('[REDACTED:'));
  assert.equal(redact(clean, { env }), clean);
  return clean;
}

test('provider keys, auth, private keys, paths and connection credentials', () => {
  for (const prefix of ['ghp_', 'gho_', 'github_pat_', 'AKIA', 'ASIA', 'AIza', 'xoxb-', 'sk_live_',
    'rk_live_', 'gsk_', 'sk-', 'sk-ant-', 'npm_', 'Bearer ', 'Basic ', 'AWS_SECRET_ACCESS_KEY=']) {
    assert.ok(!masked(prefix + payload).includes(payload));
  }
  for (const kind of ['', 'OPENSSH ', 'RSA ']) {
    const label = kind + 'PRIVATE KEY-----';
    assert.ok(!masked('-----BEGIN ' + label + '\n' + payload + '\n-----END ' + label).includes(payload));
  }
  for (const value of ['eyJ' + payload + '.eyJx.yz', 'https://user:' + payload + '@example.org',
    '/home/' + 'someone/log', '/Users/' + 'someone', 'C:' + '\\Users\\someone\\file']) masked(value);
});

test('assignment syntax, entropy and nested keys', () => {
  for (const key of ['password', 'passwd', 'secret', 'api_key', 'token', 'authorization', 'cookie',
    'set-cookie', 'DATABASE_URL', 'MONGODB_URI', 'REDIS_URL']) {
    for (const form of [key + '=', key + ': ', '--' + key + ' ']) masked(form + 'example');
    const data = [{ [key]: 'example', [canary]: true }];
    const safe = JSON.stringify(redact(data));
    assert.ok(!safe.includes(canary) && !safe.includes('example'));
    masked(JSON.stringify(data));
  }
  masked('custom=' + payload);
  for (const key of ['sha', 'commit', 'integrity']) assert.equal(redact(key + '=' + payload), key + '=' + payload);
  const prompt = 'explain password=example';
  assert.equal(redact(prompt, { providersOnly: true }), prompt);
});

test('literal and encoded environment values', () => {
  for (const suffix of ['KEY', 'TOKEN', 'SECRET', 'PASSWORD', 'PASS', 'CREDENTIAL', 'CREDENTIALS', 'AUTH', 'URL']) {
    const value = 'https://user:' + payload + '@example.org';
    const env = { ['CUSTOM_' + suffix]: value };
    for (const input of [value, encodeURIComponent(value), Buffer.from(value).toString('base64')]) masked(input, env);
  }
});

test('repository source and documentation remain unchanged', () => {
  // These two quote redaction patterns and placeholder credentials, so the redactor rewrites them by design.
  const quotesPatterns = ['MASTER_REPORT.md', 'PLAN-V3.md'];
  for (const dir of ['src', 'docs']) {
    for (const file of readdirSync(dir, { recursive: true, encoding: 'utf8' })) {
      if (!/\.(?:ts|md|json)$/.test(file) || quotesPatterns.includes(file)) continue;
      const data = readFileSync(join(dir, file), 'utf8');
      assert.ok(redact(data) === data, file);
    }
  }
});

test('long failed searches have bounded cost', () => {
  const input = ['x', 'x=', '://', 'eyJ.', '-----BEGIN PRIVATE KE'].map(s => s.repeat(50000)).join('\n');
  const start = performance.now();
  redact(input);
  assert.ok(performance.now() - start < 3000);
});

test('receipt, PR and publication diagnostics omit the canary and fail closed', t => {
  const dir = mkdtempSync(join(tmpdir(), 'publication-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const receipt = { taskId: 'example', receiptId: 'id', sonar: { gate: null }, revert: canary } as Receipt;
  const body = writeReceipt(dir, receipt);
  assert.ok(!(draftTitle(canary) + body).includes(canary));
  assert.deepEqual(scanForPublication([dir]), []);
  const text = 'intro\n' + canary;
  writeFileSync(join(dir, 'example.md'), text);
  assert.deepEqual(scanForPublication(text), ['PR:2:token']);
  assert.deepEqual(scanForPublication([dir]), [join(basename(dir), 'example.md') + ':2:token']);
  assert.deepEqual(scanForPublication([join(dir, 'missing')]), ['publication:1:scanner-error']);
});

function publicationFixture(t: TestContext) {
  const cwd = mkdtempSync(join(tmpdir(), 'scan-'));
  const run = join(cwd, 'run');
  const previous = process.env.FLAKELEDGER_TIRION;
  t.after(() => {
    rmSync(cwd, { recursive: true, force: true });
    if (previous === undefined) delete process.env.FLAKELEDGER_TIRION;
    else process.env.FLAKELEDGER_TIRION = previous;
  });
  mkdirSync(run);
  execFileSync('git', ['init', '-q'], { cwd });
  process.env.FLAKELEDGER_TIRION = 'node test/fakes/fake-tirion.ts';
  return { cwd, run };
}

test('Tirion findings block publication from either tree; missing scanner leaves native checks active', t => {
  const { cwd, run } = publicationFixture(t);
  assert.deepEqual(publicationIssues(cwd, '', run), []);
  writeFileSync(join(run, 'finding.txt'), 'example');
  assert.deepEqual(publicationIssues(cwd, '', run), ['tirion-secrets:1']);
  writeFileSync(join(cwd, 'finding.txt'), 'example');
  // A clean index must not suppress the candidate scan.
  assert.deepEqual(publicationIssues(cwd, '', run), ['tirion-secrets:2']);
  execFileSync('git', ['add', 'finding.txt'], { cwd });
  assert.deepEqual(publicationIssues(cwd, '', run), ['tirion-secrets:2']);
  process.env.FLAKELEDGER_TIRION = join(cwd, 'missing');
  const warnings = t.mock.method(console, 'warn', () => {});
  assert.deepEqual(publicationIssues(cwd, '', run), []);
  assert.match(String(warnings.mock.calls[0]?.arguments[0]), /tirion-secrets:skipped/);
  assert.deepEqual(publicationIssues(cwd, canary, run), ['PR:1:token']);
});

test('Tirion startup failure is skipped, but timeout, incomplete or malformed output and omitted findings block', t => {
  const { cwd, run } = publicationFixture(t);
  const warnings = t.mock.method(console, 'warn', () => {});
  const clean = { complete: true, findings: [] };
  const result = { pid: 0, status: null as number | null, stdout: '', error: undefined as NodeJS.ErrnoException | undefined };
  t.mock.method(childProcess, 'spawnSync', () => result);
  const scan = () => publicationIssues(cwd, '', run);
  result.error = Object.assign(new Error(), { code: 'ENOENT' });
  assert.deepEqual(scan(), []);
  assert.match(String(warnings.mock.calls[0]?.arguments[0]), /skipped/);
  result.pid = 1;
  result.error.code = 'ETIMEDOUT';
  assert.deepEqual(scan(), Array(2).fill('tirion-secrets:scanner-error'));
  result.error = undefined;
  result.status = 1;
  result.stdout = JSON.stringify({ data: { ...clean, complete: false } });
  assert.deepEqual(scan(), Array(2).fill('tirion-secrets:incomplete'));
  result.stdout = '{broken';
  assert.deepEqual(scan(), Array(2).fill('tirion-secrets:scanner-error'));
  result.stdout = JSON.stringify({ data: { ...clean, omitted_findings: 2 } });
  assert.deepEqual(scan(), ['tirion-secrets:4']);
});

test('oversized ledgers are excluded only from Tirion and native findings still block', t => {
  const { cwd, run } = publicationFixture(t);
  const warnings = t.mock.method(console, 'warn', () => {});
  const file = join(run, 'events.jsonl');
  const large = ' '.repeat(8 << 20) + '\n';
  writeFileSync(file, large);
  const scan = t.mock.method(childProcess, 'spawnSync', () => ({ status: 0,
    stdout: JSON.stringify({ data: { complete: true, findings: [] } }) }));
  assert.deepEqual(publicationIssues(cwd, '', run), []);
  assert.deepEqual(scan.mock.calls[0]?.arguments[1]?.slice(-2), ['--exclude', 'events.jsonl']);
  assert.deepEqual(scan.mock.calls[1]?.arguments[1]?.slice(-2), ['--exclude', 'run/events.jsonl']);
  assert.equal(warnings.mock.calls[0]?.arguments[0], "tirion-secrets: 1 oversized files left to FlakeLedger's scanner");
  writeFileSync(file, large + canary);
  assert.deepEqual(publicationIssues(cwd, '', run), [join('run', 'events.jsonl') + ':2:token']);
});

test('staged diff uses added line numbers, ignores removals and fails on scanner errors', () => {
  const diff = ['diff --git a/file b/file', '+++ b/file', '@@ -1 +7,2 @@', '-' + canary, '+safe', '+' + canary];
  assert.deepEqual(scanStagedDiff(diff.join('\n')), ['b/file:8:token']);
  assert.deepEqual(scanStagedDiff('Binary files differ'), ['staged:1:binary']);
  assert.deepEqual(publicationIssues(import.meta.filename), ['publication:1:scanner-error']);
});

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { runFile } from '../src/runner.ts';
import { checkImage, defaultImage, requireSandbox, sandboxCommand } from '../src/sandbox.ts';
import { runShift } from '../src/shift.ts';
import { repository } from './fakes/repository.ts';

function project(t: TestContext, files: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), 'sandbox-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), text);
  }
  return dir;
}

test('container arguments drop privileges, network and host environment, and bound the run', t => {
  const dir = project(t, { 'a.test.js': '', 'node_modules/x': '', '.flakeledger/worktrees/w/a.test.js': '' });
  process.env.SANDBOX_CANARY_TOKEN = 'do-not-pass';
  t.after(() => { delete process.env.SANDBOX_CANARY_TOKEN; });
  const { args } = sandboxCommand({ image: defaultImage, worktree: join(dir, '.flakeledger/worktrees/w'), file: 'a.test.js', seed: 7,
    timeoutMs: 1500, framework: 'node', target: true });
  const line = args.join(' ');
  for (const part of ['--network none', '--cap-drop ALL', '--security-opt no-new-privileges', '--read-only', `--user ${process.getuid?.() || 1000}:`,
    '--memory 1g', '--pids-limit 256', '--pull never', 'timeout --signal=KILL 2 node', 'FLAKE_SEED=7']) assert.ok(line.includes(part), part);
  assert.ok(!line.includes('do-not-pass') && !line.includes('docker.sock'));
  const mounts = args.filter(arg => arg.startsWith('type=bind'));
  assert.equal(mounts.length, 3);
  assert.ok(mounts.every(mount => mount.endsWith(',readonly')));
  assert.ok(mounts.some(mount => mount.includes('target=/repo/node_modules')));
  const comma = project(t, { 'a,target=/etc/a.test.js': '' });
  assert.throws(() => sandboxCommand({ image: defaultImage, worktree: join(comma, 'a,target=/etc'), file: 'a.test.js', seed: 1, timeoutMs: 1,
    framework: 'node', target: true }), /comma/);
  // A Linux install beside the repository replaces dependencies built for the host, in the checkout and in worktrees.
  mkdirSync(join(dir, '.flakeledger/sandbox/node_modules'), { recursive: true });
  for (const [worktree, target] of [[dir, '/repo/tree/node_modules'], [join(dir, '.flakeledger/worktrees/w'), '/repo/node_modules']]) {
    const mount = sandboxCommand({ image: defaultImage, worktree: worktree!, file: 'a.test.js', seed: 1, timeoutMs: 1, framework: 'node', target: true })
      .args.find(arg => arg.includes(`target=${target},`));
    assert.match(mount!, /sandbox[\\/]node_modules/);
  }
  const python = sandboxCommand({ image: 'py', worktree: dir, file: 'test_a.py', seed: 9, timeoutMs: 1, framework: 'pytest', target: true }).args;
  assert.deepEqual(python.slice(python.indexOf('timeout') + 2, python.indexOf('timeout') + 6), ['1', 'python', '-m', 'pytest']);
  assert.ok(python.includes('--junitxml=/out/report') && python.includes('PYTHONHASHSEED=9'));
});

test('Vitest and Jest run from the mounted dependencies, never from a host path', t => {
  const vitest = 'node_modules/vitest/vitest.mjs', jest = 'node_modules/jest/bin/jest.js';
  const dir = project(t, { 'a.test.js': '', [vitest]: '', [jest]: '', '.flakeledger/worktrees/w/a.test.js': '' });
  for (const [framework, script] of [['vitest', vitest], ['jest', jest]] as const) {
    for (const [worktree, root] of [[dir, '/repo/tree'], [join(dir, '.flakeledger/worktrees/w'), '/repo']]) {
      const { args } = sandboxCommand({ image: defaultImage, worktree: worktree!, file: 'a.test.js', seed: 7, timeoutMs: 1000, framework, target: true });
      const inner = args.slice(args.indexOf('timeout') + 3);
      assert.deepEqual(inner.slice(0, 2), ['node', `${root}/${script}`]);
      assert.ok(inner.includes('--outputFile=/out/report') && args.includes('CI=1'));
      assert.ok(!inner.some(arg => arg.includes(dir)));
      // Vite must be able to write its cache although the dependencies are read-only.
      assert.equal(args.includes(`${root}/node_modules/.vite:rw,size=64m`), framework === 'vitest');
    }
  }
});

test('an unavailable sandbox stops the shift before any test runs', async t => {
  for (const bad of ['', '--privileged', 'a b', 'x;y']) assert.throws(() => checkImage(bad), RangeError);
  const image = 'flakeledger.invalid/missing:0';
  assert.throws(() => requireSandbox(image), /Sandbox unavailable/);
  const { repoDir } = repository(t);
  await assert.rejects(runShift({ repoDir, runDir: join(repoDir, 'run'), minutes: 1, sandbox: image,
    runner: async () => assert.fail('a test ran without its sandbox') }), /Sandbox unavailable/);
});

let ready = true;
try { requireSandbox(defaultImage); } catch { ready = false; }
test('live container: no network, no writes, no root, no host secrets; seeds work and a hang is stopped', { skip: ready ? false : `Docker or ${defaultImage} unavailable` }, async t => {
  process.env.SANDBOX_CANARY_TOKEN = 'do-not-pass';
  t.after(() => { delete process.env.SANDBOX_CANARY_TOKEN; });
  const dir = project(t, { 'package.json': '{"type":"module"}', 'probe.test.js': `
    import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import net from 'node:net';
    test('locked down', async () => {
      assert.notEqual(process.getuid(), 0);
      assert.throws(() => fs.writeFileSync('x', ''), /EROFS|EACCES/);
      assert.equal(process.env.SANDBOX_CANARY_TOKEN, undefined);
      assert.equal(fs.existsSync('/var/run/docker.sock'), false);
      await assert.rejects(new Promise((ok, no) => net.connect(53, '1.1.1.1').once('connect', ok).once('error', no)), /ENETUNREACH/);
    });
    test('seed', () => assert.equal(Number(process.env.FLAKE_SEED) % 2, 0));`,
    'hang.test.js': "import test from 'node:test'; test('hang', () => { while (true); });" });
  const run = async (file: string, seed: number, timeoutMs = 20_000) =>
    (await runFile({ file, seed, timeoutMs, target: true, worktree: dir, sandbox: defaultImage }))[0]!;
  const [even, odd, hang] = await Promise.all([run('probe.test.js', 2), run('probe.test.js', 3), run('hang.test.js', 1, 2_000)]);
  assert.equal(even.outcome, 'pass', even.outputTail);
  assert.equal(odd.outcome, 'fail', odd.outputTail);
  assert.match(odd.outputTail, /strictly equal/);
  assert.deepEqual([hang.outcome, /Timeout after 2000 ms/.test(hang.outputTail)], ['error', true], hang.outputTail);
});

test('live shift: the hunt runs in the container, the report says so, and resume cannot leave the sandbox', { skip: ready ? false : `Docker or ${defaultImage} unavailable` }, async t => {
  const dir = project(t, { 'package.json': '{"type":"module"}', 'flakeledger.json': JSON.stringify({ tests: ['a.test.js'], allowedEdit: 'test-and-imports' }),
    'a.test.js': `import test from 'node:test'; import assert from 'node:assert/strict';
      test('parity', () => { assert.equal(process.platform, 'linux'); assert.notEqual(process.getuid(), 0); assert.equal(Number(process.env.FLAKE_SEED) % 2, 0); });` });
  const git = (...args: string[]) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { stdio: 'pipe' });
  git('init', '-q');
  git('add', '-A');
  git('commit', '-qm', 'x');
  const runDir = mkdtempSync(join(tmpdir(), 'sandbox-run-'));
  t.after(() => rmSync(runDir, { recursive: true, force: true }));
  const config = { repoDir: dir, runDir, minutes: 2, noFix: true };
  const report = await runShift({ ...config, maxSeed: 2, sandbox: defaultImage });
  assert.match(report, /Tests ran in Docker \(node:24-slim\)/);
  const outcomes = () => readFileSync(join(runDir, 'attempts.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line).outcome);
  assert.deepEqual(outcomes(), ['fail', 'pass']);
  await assert.rejects(runShift({ ...config, resume: true, maxSeed: 3, sandbox: 'node:22-slim' }), /cannot change its sandbox/);
  // Leaving the option out keeps the recorded sandbox. On a Windows or macOS host seed 4 would fail the platform check.
  await runShift({ ...config, resume: true, maxSeed: 4 });
  assert.deepEqual(outcomes(), ['fail', 'pass', 'fail', 'pass']);
});

// Build once: FROM python:3.12-slim, then RUN pip install pytest==9.1.1
const pytestImage = 'flakeledger-pytest:local';
let pytestReady = true;
try { requireSandbox(pytestImage); } catch { pytestReady = false; }
test('live pytest container: hash-seeded outcomes, no writes and no network', { skip: pytestReady ? false : `Docker or ${pytestImage} unavailable` }, async t => {
  const dir = project(t, { 'test_order.py': `import os, socket, pytest
def test_order():
    assert list({'a', 'b', 'c'})[0] == 'a'
def test_locked():
    assert os.getuid() != 0
    with pytest.raises(OSError):
        open('x', 'w')
    with pytest.raises(OSError):
        socket.create_connection(('1.1.1.1', 53), 2)
` });
  const run = async (seed: number, image = pytestImage) => (await runFile({ file: 'test_order.py', seed, timeoutMs: 20_000, target: true, worktree: dir, framework: 'pytest', sandbox: image }))[0]!;
  const rows = await Promise.all([1, 2, 3, 4, 5, 6].map(seed => run(seed)));
  assert.deepEqual(new Set(rows.map(row => row.outcome)), new Set(['pass', 'fail']), rows.map(row => row.outputTail).join('\n'));
  assert.ok(rows.every(row => row.outcome === 'pass' || row.outputTail.includes("== 'a'")));
  assert.equal((await run(rows.find(row => row.outcome === 'fail')!.seed)).outcome, 'fail');
});

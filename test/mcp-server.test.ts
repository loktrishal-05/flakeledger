import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough, Readable } from 'node:stream';
import test, { type TestContext } from 'node:test';
import pkg from '../package.json' with { type: 'json' };
import { serveMcp } from '../src/mcp-server.ts';

function repo(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'flake-mcp-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}
function request(method: string, params: unknown = {}, id: number | string = 1) {
  return JSON.stringify({ jsonrpc: '2.0', method, params, id });
}
function call(name: string, args = {}) {
  return request('tools/call', { name: 'flakeledger_' + name, arguments: args });
}
function parse(text: string) {
  return text.trim().split('\n').map(line => JSON.parse(line));
}
async function exchange(root: string, lines: string[], run?: Parameters<typeof serveMcp>[0]['run']) {
  const output = new PassThrough();
  let text = '';
  output.on('data', chunk => { text += chunk; });
  await serveMcp({ repo: root, input: Readable.from([lines.join('\r\n')]), output, run });
  return parse(text);
}

test('negotiates versions, ignores notifications and continues after protocol errors until EOF', async t => {
  const versions = ['2024-11-05', '2025-03-26', '2025-06-18', 'unknown'];
  const replies = await exchange(repo(t), [
    ...versions.map((protocolVersion, i) => request('initialize', { protocolVersion }, i)),
    '{"jsonrpc":"2.0","method":"notifications/initialized"}', '{"jsonrpc":"2.0","method":"other"}',
    '{', request('unknown'), request('tools/call'), request('ping'),
  ]);
  assert.equal(replies.length, 8);
  versions.forEach((version, id) => assert.deepEqual(replies[id], { jsonrpc: '2.0', id, result: {
    protocolVersion: id === 3 ? versions[2] : version, capabilities: { tools: {} },
    serverInfo: { name: 'flakeledger', version: pkg.version },
  } }));
  assert.equal(replies[4].id, null);
  assert.deepEqual(replies.slice(4, 7).map(r => r.error.code), [-32700, -32601, -32602]);
  assert.deepEqual(replies[7].result, {});
});

for (const reason of ['EOF', 'timeout']) {
  test(`ping remains responsive during a hunt; ${reason} stops the child`, { timeout: 20_000 }, async t => {
    const root = repo(t);
    const cliPath = join(root, 'fake.cjs');
    const ready = join(root, 'ready');
    writeFileSync(cliPath, `
      const fs = require('node:fs');
      process.on('SIGTERM', () => {
        fs.writeFileSync('terminated', 'yes');
        if (${reason === 'EOF'}) process.exit(0);
      });
      setInterval(() => {}, 1000);
      fs.writeFileSync('ready', String(process.pid));
    `);
    const input = new PassThrough();
    const output = new PassThrough();
    if (reason === 'timeout') t.mock.timers.enable({ apis: ['setTimeout'] });
    const serving = serveMcp({ repo: root, input, output, cliPath, graceMs: 2000 });
    t.after(() => { input.end(); });
    input.write(call('hunt', { runDir: 'new' }) + '\n');
    async function waitFor(path: string) {
      for (let i = 0; i < 500 && !existsSync(path); i++) await delay(10);
      assert.ok(existsSync(path));
    }
    await waitFor(ready);
    const pid = Number(readFileSync(ready, 'utf8'));
    const pong = once(output, 'data');
    input.write(request('ping', {}, 2) + '\n');
    assert.deepEqual(JSON.parse(String((await pong)[0])), { jsonrpc: '2.0', id: 2, result: {} });
    assert.ok(process.kill(pid, 0));
    const finished = once(output, 'data');
    const terminated = join(root, 'terminated');
    if (reason === 'EOF') input.end();
    else {
      t.mock.timers.tick(420_000);
      if (process.platform !== 'win32') {
        await waitFor(terminated);
        assert.ok(process.kill(pid, 0));
        t.mock.timers.tick(2000);
      }
    }
    assert.equal(JSON.parse(String((await finished)[0])).result.isError, true);
    if (reason === 'timeout') input.end();
    await serving;
    if (process.platform !== 'win32') assert.ok(existsSync(terminated));
    assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
  });
}

test('a termination signal ends the server while stdin stays open', { timeout: 10_000 }, async t => {
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    const before = process.listenerCount(signal);
    const served = serveMcp({ repo: repo(t), input: new PassThrough(), output: new PassThrough() });
    process.emit(signal);
    await served;
    assert.equal(process.listenerCount(signal), before);
  }
});

test('CLI serves only the five closed schemas and exits on EOF', t => {
  const output = execFileSync(process.execPath, ['bin/flakeledger.ts', 'mcp', 'serve', '--repo', repo(t)], {
    input: request('initialize') + '\n' + request('tools/list') + '\n', encoding: 'utf8', timeout: 60_000,
  });
  const [init, list] = parse(output);
  assert.equal(init.result.serverInfo.version, pkg.version);
  const tools = list.result.tools;
  assert.deepEqual(tools.map((tool: { name: string }) => tool.name),
    ['flakeledger_doctor', 'flakeledger_list_runs', 'flakeledger_report', 'flakeledger_verify_run', 'flakeledger_hunt']);
  for (const { description, inputSchema } of tools) {
    assert.match(description, /fix, publish, resume, delete or merge/);
    assert.equal(inputSchema.type, 'object');
    assert.equal(inputSchema.additionalProperties, false);
    assert.deepEqual(inputSchema.required, inputSchema.properties.runDir ? ['runDir'] : []);
  }
  assert.deepEqual(tools[4].inputSchema.properties.minutes, { type: 'integer', minimum: 1, maximum: 60, default: 5 });
});

test('resolves methods before params and only ignores messages without ids', async t => {
  const replies = await exchange(repo(t), [request('notifications/initialized'), request('unknown', null), request('ping', null)]);
  assert.deepEqual(replies.map(r => r.error.code), [-32601, -32601, -32602]);
});

test('bundled fixture commands omit --repo', async () => {
  const root = process.cwd();
  const calls: string[][] = [];
  await exchange(root, [call('verify_run', { runDir: 'runs/order-retest-2026-12-22' }),
    call('hunt', { runDir: 'tmp/mcp-bundled-argv-test' })], async args => {
    calls.push(args);
    return { code: 0, stdout: '', stderr: '' };
  });
  assert.deepEqual(calls, [
    ['verify-run', '--run-dir', join(root, 'runs/order-retest-2026-12-22')],
    ['run', '--run-dir', join(root, 'tmp/mcp-bundled-argv-test'), '--minutes', '5', '--max-seed', '20', '--no-fix', '--no-publish'],
  ]);
});

test('real CLI verifies bundled fixture evidence through MCP', { timeout: 60_000 }, async t => {
  const input = new PassThrough();
  const output = new PassThrough();
  const serving = serveMcp({ repo: process.cwd(), input, output });
  t.after(() => { input.end(); });
  const response = once(output, 'data');
  input.write(call('verify_run', { runDir: 'runs/order-retest-2026-12-22' }) + '\n');
  const reply = JSON.parse(String((await response)[0]));
  input.end();
  await serving;
  assert.equal(reply.result.isError, false, reply.result.content[0].text);
  assert.match(reply.result.content[0].text, /^PASS/);
});

test('reads existing reports verbatim without invoking the CLI', async t => {
  const root = repo(t);
  const original = '# Recorded evidence\n\n';
  writeFileSync(join(root, 'morning-report.md'), original);
  let calls = 0;
  const [reply] = await exchange(root, [call('report', { runDir: '.' })], async () => {
    calls++;
    throw new Error('unexpected child');
  });
  assert.equal(calls, 0);
  assert.equal(reply.result.content[0].text, original);
});

test('rejects links outside the repository including ancestors of new hunt directories', async t => {
  const root = repo(t);
  const outside = repo(t);
  try { symlinkSync(outside, join(root, 'link'), process.platform === 'win32' ? 'junction' : 'dir'); }
  catch (err) { return t.skip(`Cannot create link: ${err}`); }
  let calls = 0;
  const replies = await exchange(root, [call('verify_run', { runDir: 'link' }), call('report', { runDir: 'link' }),
    call('hunt', { runDir: 'link/missing/new' })], async () => { calls++; throw new Error('unexpected child'); });
  assert.equal(calls, 0);
  for (const reply of replies) assert.equal(reply.result.isError, true);
});

test('lists only direct run directories with evidence without spawning', async t => {
  const root = repo(t);
  for (const [dir, file] of [['a', 'manifest.json'], ['b', 'attempts.jsonl'], ['c/nested', 'manifest.json']] as const) {
    mkdirSync(join(root, 'runs', dir), { recursive: true });
    writeFileSync(join(root, 'runs', dir, file), '');
  }
  const [reply] = await exchange(root, [call('list_runs')], async () => assert.fail('unexpected child'));
  assert.equal(reply.result.content[0].text, 'a\nb');
});

test('maps commands, timeouts and exit status; scrubs reports and diagnostics', async t => {
  const root = repo(t);
  const dir = join(root, 'old');
  mkdirSync(dir);
  const secret = 'fixture value for redaction';
  const previous = process.env.MCP_SERVER_TEST_SECRET;
  process.env.MCP_SERVER_TEST_SECRET = secret;
  t.after(() => {
    if (previous === undefined) delete process.env.MCP_SERVER_TEST_SECRET;
    else process.env.MCP_SERVER_TEST_SECRET = previous;
  });
  const calls: [string[], number][] = [];
  const results = await exchange(root, [call('doctor'), call('report', { runDir: 'old' }),
    call('verify_run', { runDir: 'old', official: true }), call('verify_run', { runDir: 'old' }),
    call('hunt', { runDir: 'new' }), call('hunt', { runDir: 'other', minutes: 60, maxSeed: 200 })], async (args, ms) => {
    calls.push([args, ms]);
    if (args[0] === 'report') writeFileSync(join(dir, 'morning-report.md'), `report ${secret}`);
    return { code: args.includes('--official') ? 1 : 0, stdout: secret, stderr: secret };
  });
  assert.deepEqual(calls, [
    [['doctor'], 300000], [['report', '--repo', root, '--run-dir', dir], 300000],
    [['verify-run', '--repo', root, '--run-dir', dir, '--official'], 300000], [['verify-run', '--repo', root, '--run-dir', dir], 300000],
    [['run', '--repo', root, '--run-dir', join(root, 'new'), '--minutes', '5', '--max-seed', '20', '--no-fix', '--no-publish'], 420000],
    [['run', '--repo', root, '--run-dir', join(root, 'other'), '--minutes', '60', '--max-seed', '200', '--no-fix', '--no-publish'], 3720000],
  ]);
  assert.ok(!JSON.stringify(results).includes(secret));
  const [ping] = await exchange(root, [request('ping', {}, secret)]);
  assert.equal(ping.id, secret);
  assert.equal(results[1].result.content[0].text, 'report [REDACTED]');
  assert.match(results[2].result.content[0].text, /^FAIL/);
  assert.equal(results[2].result.isError, true);
  assert.match(results[3].result.content[0].text, /^PASS/);
});

test('rejects existing hunts, escaping paths, invalid types, bounds and extra options before execution', async t => {
  const root = repo(t);
  let calls = 0;
  const replies = await exchange(root, [call('hunt', { runDir: '.' }), call('report', { runDir: '../x' }),
    call('verify_run', { runDir: join(root, '..', 'x') }), call('hunt', { runDir: '../x' }),
    ...[0, 61, 1.5, '5'].map(minutes => call('hunt', { runDir: 'new', minutes })),
    call('hunt', { runDir: 'new', maxSeed: 201 }), call('hunt', { runDir: 'new', publish: true }),
    call('report'), call('verify_run', { runDir: 'old', official: 'false' }), call('resume')],
  async () => { calls++; throw new Error('unexpected child'); });
  assert.equal(calls, 0);
  for (const reply of replies.slice(0, 4)) assert.equal(reply.result.isError, true);
  for (const reply of replies.slice(4)) assert.equal(reply.error.code, -32602);
});

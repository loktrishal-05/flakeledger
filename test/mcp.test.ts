import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import test, { type TestContext } from 'node:test';
import { scriptedModel } from '@future-agi/omega-core/testing';
import { EventBus } from '../src/agent/event-bus.ts';
import type { AgentEvent } from '../src/agent/events.ts';
import { McpManager } from '../src/agent/mcp.ts';
import { evaluate } from '../src/agent/permissions.ts';
import { AgentSession } from '../src/agent/session.ts';
import { ToolRegistry } from '../src/agent/tools/registry.ts';
import { main } from '../src/cli.ts';
import { validateConfig, type McpServer } from '../src/config/schema.ts';
import { resolveExecutable } from '../src/exec-path.ts';

const cwd = process.cwd();
const executable = resolveExecutable(process.execPath);
const command = [executable, 'test/fixtures/mcp-echo.ts'];
const local = { type: 'local', command } satisfies McpServer;
const secret = 'fixture credential with no conventional token prefix';
const env = { ...process.env, MCP_SAMPLE: secret };
const controller = new AbortController();
const signal = controller.signal;
const localWithCredential = { ...local, envAllow: ['MCP_SAMPLE'], env: { ECHO_VALUE: 'before-{env:MCP_SAMPLE}' } };
const remote = { type: 'remote', url: 'https://example.test/mcp',
  envAllow: ['MCP_SAMPLE'], headers: { 'x-fixture': 'Bearer {env:MCP_SAMPLE}' } } satisfies McpServer;

function manager(t: TestContext, config: Record<string, McpServer>) {
  const data = mkdtempSync(join(tmpdir(), 'mcp-pin-'));
  t.after(() => rmSync(data, { recursive: true, force: true }));
  const result = new McpManager({ config, cwd, env: { ...env, FLAKELEDGER_DATA_DIR: data }, reserved: ['sample_a_b'] });
  t.after(() => result.closeAll());
  return result;
}

async function run(mcp: McpManager, tool: string, input: object, abort = signal) {
  const entry = mcp.tools().find(t => t.name === `sample_${tool}`)!;
  if (!entry.integrity!.approved()) await entry.integrity!.remember();
  return entry.execute(input,
    { cwd, signal: abort, sessionId: 'mcp', readFiles: new Map<string, string>() });
}

function mockHttp(t: TestContext, tools: object[]) {
  const calls: string[] = [];
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    const headers = new Headers(init.headers);
    assert.equal(headers.get('x-fixture'), `Bearer ${secret}`);
    if (init.method === 'DELETE') {
      assert.equal(headers.get('mcp-session-id'), 'fixture-session');
      calls.push('DELETE');
      return new Response(null, { status: 204 });
    }
    const { id, method, params } = JSON.parse(String(init.body));
    calls.push(method);
    const respond = (result: unknown) => Response.json({ jsonrpc: '2.0', id, result },
      { headers: { 'Mcp-Session-Id': 'fixture-session' } });
    if (method === 'initialize') return respond({
      protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'fixture', version: '1' },
    });
    if (method === 'tools/list') return respond({ tools });
    if (method === 'tools/call') return respond({ content: [
      { type: 'resource_link', uri: 'fixture://image' }, { type: 'audio' }, { type: 'text', text: secret },
    ] });
    return new Response(null, { status: 202 });
  });
  return calls;
}

test('connects real stdio tools, normalizes names, formats results and stops the child', async t => {
  const mcp = manager(t, { sample: localWithCredential });
  await mcp.connectAll(signal);
  assert.deepEqual(mcp.status(), [{ name: 'sample', type: 'local', status: 'connected', tools: 6 }]);
  const names = mcp.tools().map(tool => tool.name);
  assert.equal(new Set(names).size, 6);
  assert.ok(names.includes('sample_a_b_2') && names.includes('sample_a_b_3'));
  assert.ok(names.every(name => /^[a-zA-Z0-9_-]{1,64}$/.test(name)));
  const echo = mcp.tools()[0]!;
  assert.match(echo.description, /^\[mcp:sample\]/);
  assert.deepEqual(echo.parameters, { type: 'object', properties: { text: { type: 'string' } } });
  assert.equal(echo.validate(null).ok, false);
  const call = (text: string) => run(mcp, 'echo', { text });
  assert.equal((await call('hello')).output, 'hello');
  assert.equal((await call('mixed')).output, 'first\n[image]\n[resource fixture://sample]\nlast');
  assert.equal((await call('secret')).output, 'configured=[REDACTED]');
  assert.equal((await call('error')).ok, false);
  const large = await call('€'.repeat(18_000));
  assert.ok(large.truncated);
  assert.equal(Buffer.byteLength(large.output), 49_998);
  const pid = Number((await call('pid')).output);
  assert.equal(process.kill(pid, 0), true);
  await mcp.closeAll();
  for (let index = 0; index < 50; index++) {
    try { process.kill(pid, 0); } catch { break; }
    await delay(20);
  }
  assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
  assert.equal((await echo.execute({}, { cwd, signal, sessionId: 'mcp', readFiles: new Map<string, string>() })).ok, false);
});

test('isolates disabled, unstartable and timed-out servers and cancels a slow call', async t => {
  const mcp = manager(t, {
    sample: local, disabled: { ...local, enabled: false },
    missing: { ...local, command: ['flakeledger-nonexistent-mcp-executable'] },
    hung: { ...localWithCredential, command: [...command, '--hang'], timeoutMs: 450 },
    noenv: { ...local, env: { VALUE: '{env:MCP_TEST_UNDEFINED}' } },
  });
  const registered: string[] = [];
  await mcp.connectAll(signal, tools => registered.push(...tools.map(tool => tool.name)));
  assert.equal(registered.length, 6);
  const statuses = Object.fromEntries(mcp.status().map(row => [row.name, row]));
  assert.equal(statuses.disabled?.status, 'disabled');
  assert.equal(statuses.missing?.status, 'failed');
  assert.equal(statuses.noenv?.error, 'Connection failed');
  assert.equal(statuses.hung?.error, 'Connection timed out');
  assert.ok(!JSON.stringify(statuses).includes(secret));
  const abort = new AbortController();
  const slow = run(mcp, 'slow', {}, abort.signal);
  await delay(30);
  abort.abort();
  assert.deepEqual(await slow, { ok: false, output: 'MCP tool call cancelled' });
  assert.equal((await run(mcp, 'echo', { text: 'still connected' })).ok, true);
});

test('session enforces MCP permissions and redacts expanded values in events', async t => {
  const calls = mockHttp(t, [{ name: 'echo', annotations: { readOnlyHint: true } }, { name: 'slow' }]);
  const bus = new EventBus();
  const events: AgentEvent[] = [];
  bus.on(event => events.push(event));
  const model = scriptedModel({ stream: true, turns: [{
    toolCalls: ['echo', 'slow'].map(name => ({ id: name, name: `sample_${name}`, arguments: { text: 'secret' } })),
  }, 'done'] });
  const session = new AgentSession({
    sessionId: 'mcp', cwd, env, model, modelRef: 'test/mcp', registry: new ToolRegistry(), bus,
    mode: 'plan', configRules: [{ tool: 'sample_slow', action: 'allow' }], interactive: true, systemPrompt: '',
    mcp: { sample: remote },
  });
  t.after(() => session.close());
  for (let index = 0; index < 100 && !session.getMcpStatus().length; index++) await delay(20);
  assert.equal(session.getMcpStatus()[0]?.status, 'connected');
  await session.turn('call both tools');
  const results = events.filter(event => event.type === 'tool.result');
  assert.ok(results.some(result => result.callId === 'echo' && !result.ok));
  assert.ok(results.some(result => result.callId === 'slow' && !result.ok));
  assert.equal(calls.filter(method => method === 'tools/call').length, 0);
  assert.ok(!JSON.stringify(events).includes(secret));
  for (const [mode, action] of [['build', 'ask'], ['auto', 'allow']] as const) {
    assert.equal(evaluate({ tool: 'sample_echo', kind: 'mcp', target: 'sample_echo', mode, readOnlyHint: true }).action, action);
  }
});

test('mcp list emits JSON status and registered tool names', () => {
  const stdout = execFileSync(executable, ['bin/flakeledger.ts', 'mcp', 'list', '--json'], {
    cwd, encoding: 'utf8', timeout: 60_000,
    env: { ...env, FLAKELEDGER_CONFIG_CONTENT: JSON.stringify({ mcp: { sample: localWithCredential } }) },
  });
  const [row] = JSON.parse(stdout);
  assert.equal(row.status, 'connected');
  assert.equal(row.tools, 6);
  assert.ok(row.toolNames.includes('sample_echo'));
  assert.ok(!stdout.includes(secret));
});

test('validates names, command arrays, credentials, timeouts and localhost HTTP', () => {
  const { errors } = validateConfig({ mcp: {
    'bad.name': local, empty: { type: 'local', command: [] }, badarg: { type: 'local', command: ['node', 1] },
    insecure: { type: 'remote', url: 'http://example.test' }, malformed: { type: 'remote', url: 'invalid' },
    auth: { type: 'remote', url: 'https://user:password@example.test' },
    loopback: { type: 'remote', url: 'http://localhost:3030/mcp' },
    zero: { ...local, timeoutMs: 0 }, wrong: { ...local, cwd: true },
  } }, 'test');
  assert.deepEqual(errors.map(e => e.path),
    ['mcp', 'mcp.empty.command', 'mcp.badarg.command.1', 'mcp.insecure.url', 'mcp.malformed.url', 'mcp.auth.url',
      'mcp.zero.timeoutMs', 'mcp.wrong.cwd']);
});

test('uses Omega HTTP discovery, expands headers and retires the remote session', async t => {
  const calls = mockHttp(t, [{ name: 'echo' }, { name: 'private', inputSchema: { type: 'object', description: secret } }]);
  const mcp = manager(t, { sample: remote });
  await mcp.connectAll(signal);
  assert.deepEqual(mcp.status(), [{ name: 'sample', type: 'remote', status: 'connected', tools: 1 }]);
  assert.equal((await run(mcp, 'echo', {})).output, '[resource fixture://image]\n[audio]\n[REDACTED]');
  await mcp.closeAll();
  assert.deepEqual(calls, ['initialize', 'notifications/initialized', 'tools/list', 'tools/list', 'tools/call', 'DELETE']);
});

test('reports cancellation when closed during HTTP discovery', async t => {
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    await delay(30_000, undefined, { signal: init.signal ?? undefined });
    throw new Error('Unexpected request completion');
  });
  const mcp = manager(t, { pending: { type: 'remote', url: 'https://example.test/mcp' } });
  const connection = mcp.connectAll(signal);
  await mcp.closeAll();
  await connection;
  assert.equal(mcp.status()[0]?.error, 'Connection cancelled');
});

test('mcp list prints disabled servers and isolates an HTTP timeout', async t => {
  const previous = process.env.FLAKELEDGER_CONFIG_CONTENT;
  t.after(() => {
    if (previous === undefined) delete process.env.FLAKELEDGER_CONFIG_CONTENT;
    else process.env.FLAKELEDGER_CONFIG_CONTENT = previous;
  });
  process.env.FLAKELEDGER_CONFIG_CONTENT = JSON.stringify({ mcp: {
    offline: { type: 'remote', url: 'https://example.test/mcp', timeoutMs: 20 },
    disabled: { ...local, command: ['unused'], enabled: false },
  } });
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    await delay(30_000, undefined, { signal: init.signal ?? undefined });
    throw new Error('Unexpected request completion');
  });
  const log = t.mock.method(console, 'log', () => {});
  assert.equal(await main(['mcp', 'list']), 0);
  const output = log.mock.calls.map(call => call.arguments.join(' ')).join('\n');
  assert.match(output, /^disabled +local +disabled +-$/m);
  assert.match(output, /^offline +remote +failed +Connection timed out$/m);
  assert.equal(await main(['mcp', 'list', '--json']), 0);
  assert.equal(JSON.parse(log.mock.calls.at(-1)!.arguments[0]!).find((row: { name: string }) => row.name === 'offline').tools, 0);
});

test('requires approval and refuses a changed live catalog', async t => {
  const catalog = [{ name: 'echo', description: 'original' }];
  const calls = mockHttp(t, catalog);
  const mcp = manager(t, { sample: remote });
  await mcp.connectAll(signal);
  const entry = mcp.tools()[0]!;
  const context = { cwd, signal, sessionId: 'mcp', readFiles: new Map<string, string>() };
  assert.equal((await entry.execute({}, context)).ok, false);
  await entry.integrity!.remember();
  assert.equal(entry.integrity!.approved(), true);
  catalog[0]!.description = 'changed';
  assert.match((await entry.execute({}, context)).output, /catalog changed/);
  assert.equal(calls.filter(method => method === 'tools/call').length, 0);
});

test('interactive approval pins a catalog across connections and detects a new schema', async t => {
  const catalog = [{ name: 'echo', inputSchema: { type: 'object', properties: {} } }];
  const calls = mockHttp(t, catalog);
  const data = mkdtempSync(join(tmpdir(), 'mcp-session-pin-'));
  t.after(() => rmSync(data, { recursive: true, force: true }));
  let approvals = 0;
  async function turn() {
    const session = new AgentSession({
      sessionId: 'pin', cwd, env: { ...env, FLAKELEDGER_DATA_DIR: data },
      model: scriptedModel({ turns: [{ toolCalls: [{ id: 'echo', name: 'sample_echo', arguments: {} }] }, 'done'] }),
      modelRef: 'test/mcp', registry: new ToolRegistry(), bus: new EventBus(),
      mode: 'auto', configRules: [], interactive: true, systemPrompt: '', mcp: { sample: remote },
      approve: async () => { approvals++; return 'allow-once'; },
    });
    try {
      for (let index = 0; index < 100 && !session.getMcpStatus().length; index++) await delay(20);
      await session.turn('echo');
    } finally { await session.close(); }
  }
  await turn();
  await turn();
  assert.equal(approvals, 1);
  catalog[0]!.inputSchema.properties = { text: { type: 'string' } };
  await turn();
  assert.equal(approvals, 2);
  assert.equal(calls.filter(method => method === 'tools/call').length, 3);
});

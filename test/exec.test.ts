import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import test, { type TestContext } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { functionModel, scriptedModel, type ScriptedTurn } from '@future-agi/omega-core/testing';
import { decodeEvents } from '../src/agent/events.ts';
import { runExec } from '../src/exec.ts';
import { SessionStore } from '../src/session/store.ts';

function setup(t: TestContext) {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'exec-')));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const path = (name: string) => join(cwd, name);
  const store = new SessionStore(path('data'));
  const env = { FLAKELEDGER_CONFIG_DIR: path('global') };
  async function run(args: string[], input = '', turns: ScriptedTurn[] = ['answer'], io: Parameters<typeof runExec>[1] = {}, trusted = true) {
    const model = scriptedModel({ turns, stream: true });
    let out = '', err = '';
    const code = await runExec(trusted ? ['--trust-project', ...args] : args, { cwd, env, store, model, stdin: Readable.from([input]),
      stdout: { write(s) { out += s; } }, stderr: { write(s) { err += s; } }, ...io });
    return { code, out, err, messages: model.requests[0]?.messages };
  }
  return { path, store, run, cwd };
}

function call(name: string, args: Record<string, string>) {
  return { toolCalls: [{ name, arguments: args, id: 'call' }] };
}

const question = 'explain';
const note = 'note.txt';
const read = call('read', { path: note });

test('untrusted exec with --yes remains inspection-only', async t => {
  const { run, path } = setup(t);
  const args = [question, '--yes', '--mode', 'auto'];
  const write = call('write', { path: note, content: 'new' });
  const { code, err } = await run(args, '', [write, 'done'], {}, false);
  assert.equal(code, 0, err);
  assert.match(err, /not permitted/);
  assert.equal(existsSync(path(note)), false);
  const trusted = await run([...args, '--trust-project'], '', [write, 'done', 'Checks still needed.'], {}, false);
  assert.equal(trusted.code, 0, trusted.err);
  assert.match(trusted.out, /Verification: unverified/);
  assert.equal(readFileSync(path(note), 'utf8'), 'new');
});

test('trusted exec with --yes still denies configured asks', async t => {
  const { run, path } = setup(t);
  const env = { FLAKELEDGER_CONFIG_DIR: path('global'), FLAKELEDGER_CONFIG_CONTENT: JSON.stringify({
    permissions: [{ tool: 'write', pattern: note, action: 'ask' }],
  }) };
  const { code, err } = await run([question, '--yes'], '', [call('write', { path: note, content: 'new' }), 'done'], { env });
  assert.equal(code, 0, err);
  assert.match(err, /Approval denied/i);
  assert.equal(existsSync(path(note)), false);
});

test('trusted exec with --yes still requires dependency review', async t => {
  const { run, path } = setup(t);
  const file = 'package.json';
  const content = JSON.stringify({ dependencies: { example: '1.0.0' } });
  const { code, err } = await run([question, '--yes'], '', [call('write', { path: file, content }), 'done']);
  assert.equal(code, 0, err);
  assert.match(err, /Explicit approval required/);
  assert.equal(existsSync(path(file)), false);
});

for (const [args, input, expected] of [
  [[question], '', question], [[], 'piped', 'piped'], [['-'], 'explicit', 'explicit'],
  [[question], 'more', `${question}\n\n\`\`\`\nmore\n\`\`\``],
] as const) {
  test(`exec prompt ${args.join()} with stdin '${input}'`, async t => {
    const { run, path } = setup(t);
    const { messages, out, code, err } = await run([...args, '--no-session'], input);
    assert.equal(code, 0, err);
    assert.equal(messages?.at(-1)?.content, expected);
    assert.equal(out, 'answer\n');
    assert.equal(existsSync(path('data')), false);
  });
}

test('JSONL mirrors the session in order and the last message goes to a separate file', async t => {
  const { run, path, store } = setup(t);
  const file = 'answer.md';
  const { out, err, code } = await run([question, '--json', '--output-last-message', file]);
  assert.equal(code, 0, err);
  assert.equal(err, '');
  const { events, errors } = decodeEvents(out);
  assert.deepEqual(errors, []);
  const types = events.map(e => e.type);
  assert.deepEqual(types, ['session.start', 'turn.start', 'text.delta', 'message.end', 'usage', 'turn.end']);
  const saved = await store.load(events[0]!.sessionId);
  assert.ok(saved.integrity.ok);
  assert.deepEqual(saved.events.map(e => e.type), types);
  assert.equal(readFileSync(path(file), 'utf8'), 'answer');
});

test('instructions, environment, selected agent and multiple attachments reach the model', async t => {
  const { run, path } = setup(t);
  const instructions = 'Follow local conventions';
  writeFileSync(path('AGENTS.md'), instructions);
  writeFileSync(path(note), 'attachment');
  const { messages, code, err } = await run([question, '--agent', 'explore', '-f', note, '--file', 'AGENTS.md']);
  assert.equal(code, 0, err);
  const system = String(messages?.[0]?.content);
  for (const part of [instructions, '<environment>', 'Read-only subagent']) assert.ok(system.includes(part));
  assert.match(String(messages?.at(-1)?.content), /attachment[\s\S]*AGENTS.md/);
});

test('invalid flags, missing prompt and escaping paths are usage errors', async t => {
  const { run } = setup(t);
  for (const args of [[], ['--timeout', '0'], ['--max-turns', '1.5'], ['--no-session', '-c'],
    ['-f', '../other'], ['--output-last-message', '.env'], ['--bad'], ['--agent', 'unknown'], ['--mode', 'bad']]) {
    const { code, err } = await run(args.length ? [question, ...args] : []);
    assert.equal(code, 2, args.join(' '));
    assert.ok(err);
  }
});

function assertProtectedFile(err: string, tool: string) {
  const reason = 'Protected file. The user may grant exact path access in user config (sensitive.json).';
  assert.ok(err.split('\n').includes(`✗ ${tool} failed: ${reason}`), err);
}

for (const [flags, pathName, allowed] of [
  [[], note, false], [['--yes'], note, true], [['--mode', 'auto'], note, true], [['--yes'], '.env', false],
] as const) {
  test(`write ${pathName} with ${flags.join(' ') || 'default permissions'}`, async t => {
    const { run, path } = setup(t);
    const write = call('write', { path: pathName, content: 'new' });
    const { code, err } = await run([question, ...flags], '', [write, 'finished', 'Checks still needed.']);
    assert.equal(code, 0, err);
    assert.equal(existsSync(path(pathName)), allowed);
    if (pathName === '.env') assertProtectedFile(err, 'write');
    else if (!allowed) assert.match(err, /approval required \(headless\)/);
  });
}

test('JSON tool results redact secrets and human progress stays on stderr', async t => {
  const { run, path } = setup(t);
  const marker = crypto.randomUUID();
  const env = { EXEC_TEST_SECRET: marker, FLAKELEDGER_TRUST_PROJECT: '1', FLAKELEDGER_CONFIG_DIR: path('global') };
  writeFileSync(path(note), marker);
  const json = await run([question, '--json'], '', [read, 'ok'], { env });
  assert.ok(!json.out.includes(marker));
  assert.match(decodeEvents(json.out).events.find(e => e.type === 'tool.result')!.output, /REDACTED/);
  const { out, err } = await run([question], '', [read, { content: 'ok', usage: { inputTokens: 5611, outputTokens: 288 } }]);
  assert.equal(out, 'ok\n');
  assert.match(err, /● read note.txt/);
  assert.match(err, /tokens 5,611 in · 288 out · \$0.0000 · \d+\.\ds/);
});

test('JSON completion status is bound to the session ledger', async t => {
  const { run, store, path } = setup(t);
  const write = call('write', { path: note, content: 'new' });
  const { out, err, code } = await run([question, '--json', '--yes', '--output-last-message', 'last.txt'], '',
    [write, 'done', 'Checks still needed.']);
  assert.equal(code, 0, err);
  const { events, errors } = decodeEvents(out);
  assert.deepEqual(errors, []);
  const status = events.find(e => e.type === 'verify.status');
  const end = events.find(e => e.type === 'turn.end');
  assert.equal(status?.status, 'unverified');
  assert.match(status!.candidateHash!, /^[a-f0-9]{64}$/);
  assert.equal(end?.verification, 'unverified');
  assert.equal(end?.candidateHash, status?.candidateHash);
  const { integrity, events: saved } = await store.load(events[0]!.sessionId);
  assert.ok(integrity.ok);
  assert.equal(saved.find(e => e.type === 'verify.status')?.candidateHash, status?.candidateHash);
  assert.match(readFileSync(path('last.txt'), 'utf8'), /Verification: unverified\.$/);
});

test('continue and explicit session restore history and advance the turn number', async t => {
  const { run, store, cwd } = setup(t);
  await run([question]);
  const { id } = (await store.latest(cwd))!;
  const next = await run(['-c', 'next']);
  assert.deepEqual(next.messages?.slice(1).map(m => m.content), [question, 'answer', 'next']);
  assert.equal((await run(['--session', id, 'last'])).code, 0);
  const { events, integrity } = await store.load(id);
  assert.ok(integrity.ok);
  assert.deepEqual(events.filter(e => e.type === 'turn.end').map(e => e.turn), [1, 2, 3]);
});

test('--yes cannot grant protected shell commands or a protected section of a patch', async t => {
  const { run, path } = setup(t);
  const patch = '*** Begin Patch\n*** Add File: normal\n+ok\n*** Add File: .env\n+blocked\n*** End Patch';
  const patchRequest = call('apply_patch', { patch });
  for (const request of [patchRequest, call('bash', { command: 'git push --force' })]) {
    const { err } = await run([question, '--yes'], '', [request, 'done']);
    if (request === patchRequest) assertProtectedFile(err, 'apply_patch');
    else {
      assert.match(err, /denied: .*protected target/);
      assert.match(err, /S03\.1 restricted: destructive or external operation/);
    }
  }
  assert.ok(!existsSync(path('normal')) && !existsSync(path('.env')));
});

test('--yes denies restricted commands even without a protected target rule', async t => {
  const { run, path } = setup(t);
  writeFileSync(path(note), 'keep');
  const { out, err } = await run([question, '--yes', '--json'], '', [call('bash', { command: 'rm note.txt' }), 'done']);
  assert.equal(err, '');
  const { events } = decodeEvents(out);
  assert.equal(events.find(e => e.type === 'tool.approval')?.decision, 'deny');
  const result = events.find(e => e.type === 'tool.result');
  assert.equal(result?.ok, false);
  assert.match(result!.output, /Approval denied: S03\.1 restricted: destructive or external operation/);
  assert.equal(readFileSync(path(note), 'utf8'), 'keep');
});

test('timeout interrupts an open stdin pipe', async t => {
  const { run } = setup(t);
  const stdin = new Readable({ read() {} });
  assert.equal((await run(['--timeout', '0.01'], '', ['unused'], { stdin })).code, 124);
});

test('approved shell progress records the duration and successful result', async t => {
  const { run } = setup(t);
  const { err } = await run([question, '--yes'], '', [call('bash', { command: 'echo ok' }), 'done']);
  assert.match(err, /● bash echo ok \(\d+\.\ds\) ✓/);
});

test('scripted preset works without injection and remains available on resume', async t => {
  const { run } = setup(t);
  for (const args of [['--model', 'scripted/demo'], ['-c']]) {
    const { code, out, err } = await run([question, ...args], '', ['unused'], { model: undefined });
    assert.equal(code, 0, err);
    assert.match(out, /scripted provider/);
  }
});

test('provider requests, JSON, persisted session and last message exclude secrets', async t => {
  const { run, path, store } = setup(t);
  const key = 'gh' + 'p_' + 'synthetic'.repeat(4);
  const privateValue = 'only' + 'InTool';
  writeFileSync(path(note), 'password=' + privateValue);
  writeFileSync(path('attached.txt'), key);
  const model = scriptedModel({ turns: [read, key], stream: true });
  const result = await run([key, '--file', 'attached.txt', '--json', '--output-last-message', 'last'], '', undefined, { model });
  assert.equal(result.code, 0, result.err);
  assert.match(result.err, /masked/);
  assert.equal(model.requests.length, 2);
  const id = decodeEvents(result.out).events[0]!.sessionId;
  const saved = await store.load(id);
  assert.ok(saved.integrity.ok);
  for (const data of [model.requests, result.out, saved, readFileSync(path('last'), 'utf8')]) {
    for (const value of [key, privateValue]) assert.equal(JSON.stringify(data).includes(value), false);
  }
});

for (const code of [1, 3, 124, 130]) {
  test(`exit ${code} preserves the failed session`, async t => {
    const { run, store, cwd } = setup(t);
    const args = [question];
    if (code === 3) args.push('--max-turns', '1');
    if (code === 124) args.push('--timeout', '0.5');
    const slow = functionModel({ stream: true, respond: async () => {
      if (code === 130) process.emit('SIGINT');
      await sleep(650);
      return 'late';
    } });
    const result = await run(args, '', code === 1 ? [new Error('offline')] : [read, 'forced'], code >= 124 ? { model: slow } : {});
    assert.equal(result.code, code, result.err);
    const { id } = (await store.latest(cwd))!;
    assert.ok(result.err.includes(id));
    const { events, integrity } = await store.load(id);
    assert.ok(integrity.ok);
    assert.equal(events.find(e => e.type === 'turn.end')?.reason, code >= 124 ? 'cancelled' : code === 3 ? 'max-turns' : 'error');
  });
}
test('exec --review emits a verdict after edits', async t => {
  const { run } = setup(t);
  const { code, out } = await run([question, '--review', '--yes', '--json'], '', [
    call('write', { path: note, content: 'new' }), 'done',
    JSON.stringify({ verdict: 'clear', findings: 'No blocking findings' }),
    'No verification run',
  ]);
  assert.equal(code, 0);
  const verdicts = decodeEvents(out).events.filter(e => e.type === 'review.verdict');
  assert.equal(verdicts.length, 1);
  assert.equal(verdicts[0]?.verdict, 'clear');
});

import assert from 'node:assert/strict';
import { execFile, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { makeEvent } from '../src/agent/events.ts';
import { resolveExecutable } from '../src/exec-path.ts';
import { verifyChain } from '../src/ledger.ts';
import { sessionsCommand } from '../src/session/cli.ts';
import { SessionStore, historyFromEvents, titleFromPrompt } from '../src/session/store.ts';

const node = resolveExecutable(process.execPath);
const cli = fileURLToPath(new URL('../bin/flakeledger.ts', import.meta.url));
const exec = promisify(execFile);
const data = (t: TestContext) => {
  const root = mkdtempSync(join(tmpdir(), 'flakeledger-session-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return { root, env: { ...process.env, FLAKELEDGER_DATA_DIR: root }, store: new SessionStore(root) };
};
const base = (sessionId: string, turn: number, at = '2026-12-17T12:30:00Z') => ({ sessionId, turn, at });
const start = (cwd: string, at = '2026-12-17T12:00:00Z') => ({ cwd, model: 'test', agent: 'build', mode: 'build' as const, at });
const turnEnd = (id: string, turn: number) => makeEvent('turn.end', base(id, turn), { reason: 'done', durationMs: 1 });
const ledger = (root: string, id: string) => join(root, 'sessions', id, 'events.jsonl');

test('round-trips events and derives metadata, usage and transcript', async t => {
  const { store, root } = data(t);
  const { id, append } = await store.create(start(root));
  const turn = base(id, 1);
  const prompt = '/build @src/file.ts Fix the parser\nSecond line';
  await append(makeEvent('turn.start', turn, { prompt }));
  await append(makeEvent('text.delta', turn, { messageId: 'm', text: 'Partial' }));
  await append(makeEvent('text.delta', turn, { messageId: 'm', text: ' text' }));
  await append(makeEvent('message.end', turn, { messageId: 'm', role: 'assistant', text: 'Finished' }));
  await append(makeEvent('tool.call', turn, { tool: 'read', callId: 'c', input: {}, title: 'Read parser' }));
  await append(makeEvent('tool.result', turn, { callId: 'c', ok: true, output: '', durationMs: 1 }));
  await append(makeEvent('usage', turn, { model: 'test', inputTokens: 12, outputTokens: 5, costUsd: 0.1 }));
  await append(makeEvent('usage', turn, { model: 'test', inputTokens: 1, outputTokens: 3 }));
  await append(turnEnd(id, 1));
  const { meta, events, integrity } = await store.load(id);
  assert.ok(meta);
  assert.deepEqual(integrity, { ok: true, recovered: false });
  assert.deepEqual(verifyChain(events), { ok: true });
  assert.deepEqual(events.map(event => event.seq), Array.from({ length: 10 }, (_, i) => i + 1));
  assert.equal(events[1]?.type, 'turn.start');
  assert.equal(meta.title, 'Fix the parser');
  assert.equal(meta.turns, 1);
  assert.equal(meta.inputTokens, 13);
  assert.equal(meta.outputTokens, 8);
  assert.equal(meta.costUsd, 0.1);
  assert.equal(meta.updatedAt, turn.at);
  assert.deepEqual(historyFromEvents(events), [{
    turn: 1, prompt, assistantText: 'Finished', tools: [{ tool: 'read', title: 'Read parser', ok: true }],
  }]);
  assert.equal(titleFromPrompt('@file /build'), '');
  assert.equal(titleFromPrompt('界'.repeat(31)), '界'.repeat(30));
  await assert.rejects(append(turnEnd('wrong', 1)), /Invalid session event/);
});

test('store redacts explicit secrets from ledger and metadata', async t => {
  const root = mkdtempSync(join(tmpdir(), 'flakeledger-session-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const secret = randomBytes(24).toString('hex');
  const store = new SessionStore(root, [secret]);
  const { id, append } = await store.create(start(root));
  const turn = base(id, 1);
  await append(makeEvent('turn.start', turn, { prompt: `password=${secret}` }));
  await append(makeEvent('message.end', turn, { messageId: 'm', role: 'assistant', text: `answer ${secret}` }));
  await append(turnEnd(id, 1));
  const bytes = Buffer.from(secret);
  for (const file of [ledger(root, id), join(root, 'sessions', id, 'meta.json')]) {
    const text = readFileSync(file, 'utf8');
    for (const variant of [secret, encodeURIComponent(secret), bytes.toString('base64'), bytes.toString('base64url')]) {
      assert.equal(text.includes(variant), false, file);
    }
  }
  const loaded = await store.load(id);
  assert.ok(loaded.integrity.ok);
  assert.deepEqual(verifyChain(loaded.events), { ok: true });
  assert.equal(JSON.stringify(loaded.events).includes(secret), false);
  const exported = JSON.stringify(await store.export(id));
  assert.equal(exported.includes(secret), false);
});

for (const cwd of ['/home/runner/project', 'C:\\Users\\runner\\project', '/home/runner/work/_temp/flakeledger-session-Kd92Gb']) {
  test('matches sessions independently of home redaction for ' + cwd, async t => {
    const { store, root } = data(t);
    const { id, append } = await store.create(start(cwd));
    await append(turnEnd(id, 1));
    await store.create(start(cwd.replace('runner', 'another')));
    assert.equal((await store.latest(cwd))?.turns, 1);
    assert.deepEqual((await store.list({ cwd })).map(meta => meta.id), [id]);
    assert.ok(!readFileSync(ledger(root, id), 'utf8').includes('runner'));
    const fork = await store.fork(id, 1);
    assert.equal((await store.list({ cwd })).length, 2);
    assert.ok(!JSON.stringify(await store.export(fork.id)).includes('cwdHash'));
  });
}

test('lists newest sessions, filters cwd and repairs missing, corrupt and stale metadata', async t => {
  const { store, root } = data(t);
  assert.deepEqual(await store.list(), []);
  const older = await store.create(start(root));
  const newer = await store.create(start(join(root, 'other'), '2026-12-17T12:01:00Z'));
  const missing = join(root, 'sessions', older.id, 'meta.json');
  const corrupt = join(root, 'sessions', newer.id, 'meta.json');
  rmSync(missing);
  writeFileSync(corrupt, '{');
  mkdirSync(join(root, 'sessions', '.unpublished'));
  assert.deepEqual((await store.list()).map(meta => meta.id), [newer.id, older.id]);
  assert.equal(JSON.parse(readFileSync(missing, 'utf8')).id, older.id);
  assert.equal(JSON.parse(readFileSync(corrupt, 'utf8')).id, newer.id);
  const event = turnEnd(older.id, 1);
  writeFileSync(missing, '{"id":"stale"}');
  await older.append(event);
  assert.equal((await store.latest(root))?.turns, 1);
  assert.deepEqual((await store.list({ cwd: root })).map(meta => meta.id), [older.id]);
  assert.deepEqual((await store.list({ limit: 1 })).map(meta => meta.id), [older.id]);
  await assert.rejects(store.list({ limit: -1 }), /Invalid session list limit/);
});

test('recovers a torn tail while preserving complete malformed or tampered lines', async t => {
  const { store, root } = data(t);
  const { id, append } = await store.create(start(root));
  await append(turnEnd(id, 1));
  const path = ledger(root, id);
  const complete = readFileSync(path, 'utf8');
  appendFileSync(path, '{"partial":');
  assert.deepEqual(await store.verify(id), { ok: true, recovered: true, events: 2, turns: 1 });
  assert.equal(readFileSync(path, 'utf8'), complete);
  await append(turnEnd(id, 2));
  const intact = readFileSync(path, 'utf8');
  writeFileSync(path, intact.replace('"reason":"done"', '"reason":"error"'));
  const broken = { ok: false, firstBadSeq: 2, recovered: false, events: 1, turns: 0 };
  assert.deepEqual(await store.verify(id), broken);
  await assert.rejects(append(turnEnd(id, 3)), /seq 2/);
  await assert.rejects(store.export(id), /seq 2/);
  await assert.rejects(store.fork(id, 0), /seq 2/);
  const [first, , third] = intact.split('\n');
  writeFileSync(path, `${first}\n{malformed}\n${third}\n`);
  assert.deepEqual(await store.verify(id), broken);
  assert.match(readFileSync(path, 'utf8'), /malformed/);
  writeFileSync(path, '');
  assert.deepEqual(await store.verify(id), { ...broken, firstBadSeq: 1, events: 0 });
});

test('forks the first completed turn and can append independently', async t => {
  const { store, root } = data(t);
  const { id, append } = await store.create(start(root));
  for (let turn = 1; turn <= 3; turn++) {
    await append(makeEvent('turn.start', base(id, turn), { prompt: `turn ${turn}` }));
    await append(turnEnd(id, turn));
  }
  const fork = await store.fork(id, 1);
  const copy = await store.load(fork.id);
  assert.notEqual(fork.id, id);
  assert.equal(copy.meta?.parentId, id);
  assert.equal(copy.meta?.forkedAtTurn, 1);
  assert.equal(copy.meta?.turns, 1);
  assert.deepEqual(copy.events.map(event => [event.sessionId, event.turn]), [[fork.id, 0], [fork.id, 1], [fork.id, 1]]);
  await fork.append(turnEnd(fork.id, 2));
  assert.equal((await store.verify(fork.id)).turns, 2);
  assert.equal((await store.verify(id)).turns, 3);
  assert.equal((await store.verify((await store.fork(id, 0)).id)).events, 1);
  await assert.rejects(store.fork(id, 4), /Invalid fork turn/);
});

test('exports portable events, persists import provenance and deletes to trash', async t => {
  const { store, root } = data(t);
  const { id, append } = await store.create(start(homedir()));
  await append(makeEvent('turn.start', base(id, 1), { prompt: join(homedir(), 'project') }));
  const bundle = await store.export(id);
  assert.equal(bundle.meta.cwd, '.');
  assert(!JSON.stringify(bundle).includes(JSON.stringify(homedir()).slice(1, -1)));
  assert(!Object.hasOwn(bundle.events[0]!, 'hash'));
  const copy = await store.import(bundle);
  assert.notEqual(copy.id, id);
  assert.equal((await store.load(copy.id)).meta?.importedFrom, id);
  assert.deepEqual(await store.verify(copy.id), { ok: true, recovered: false, events: 2, turns: 0 });
  await assert.rejects(store.import({}), /Invalid session bundle/);
  await assert.rejects(store.import({ ...bundle, events: [bundle.events[1]] }), /Invalid session bundle events/);
  await assert.rejects(store.import({ ...bundle, meta: { ...bundle.meta, cwd: '../escape' } }), /Invalid session bundle cwd/);
  await assert.rejects(store.import({ ...bundle, meta: { ...bundle.meta, turns: 99 } }), /Invalid session bundle metadata/);
  await assert.rejects(store.load('../escape'), /Invalid session ID/);
  const trash = await store.delete(id);
  assert(trash.startsWith(join(root, 'trash', id)));
  assert(!existsSync(ledger(root, id)));
  assert(existsSync(join(trash, 'events.jsonl')));
  await assert.rejects(store.load(id), /Session not found/);
  await assert.rejects(store.append(id, turnEnd(id, 1)), /Session not found/);
});

test('two processes can append to the same session without chain or counter corruption', async t => {
  const { store, root, env } = data(t);
  const { id } = await store.create(start(root));
  const script = `
    import { SessionStore } from './src/session/store.ts';
    const [sessionId, offset] = process.argv.slice(1);
    const store = new SessionStore(process.env.FLAKELEDGER_DATA_DIR);
    for (let i = 1; i <= 12; i++) {
      await store.append(sessionId, { sessionId, turn: i + Number(offset), at: new Date().toISOString(),
        type: 'turn.end', v: 1, reason: 'done', durationMs: 1 });
    }
  `;
  const run = (offset: string) => exec(node, ['--input-type=module', '-e', script, id, offset], { env, timeout: 25_000 });
  await Promise.all([run('0'), run('12')]);
  const { events, integrity, meta } = await store.load(id);
  assert.equal(integrity.ok, true);
  assert.equal(meta?.turns, 24);
  assert.equal(new Set(events.map(event => event.turn)).size, 25);
});

test('a second console cannot record a turn that another console already started', async t => {
  const { store, root } = data(t);
  const { id, append } = await store.create(start(root));
  await append(makeEvent('turn.start', base(id, 1), { prompt: 'first console' }));
  await assert.rejects(append(makeEvent('turn.start', base(id, 1), { prompt: 'second console' })), /Another console/);
  await append(makeEvent('turn.start', base(id, 2), { prompt: 'next' }));
  assert.ok((await store.verify(id)).ok);
});

test('overlapping writes in the same process serialize across store instances', async t => {
  const { store, root } = data(t);
  const { id, append } = await store.create(start(root));
  await Promise.all([append(turnEnd(id, 1)), new SessionStore(root).append(id, turnEnd(id, 2))]);
  assert.deepEqual(await store.verify(id), { ok: true, recovered: false, events: 3, turns: 2 });
});

test('sessions command handles JSON, bundles and path validation', async t => {
  const { store, root, env } = data(t);
  const original = process.env.FLAKELEDGER_DATA_DIR;
  process.env.FLAKELEDGER_DATA_DIR = env.FLAKELEDGER_DATA_DIR;
  t.after(() => {
    if (original === undefined) delete process.env.FLAKELEDGER_DATA_DIR;
    else process.env.FLAKELEDGER_DATA_DIR = original;
  });
  const log = t.mock.method(console, 'log', () => {});
  const run = async (...args: string[]) => {
    log.mock.resetCalls();
    assert.equal(await sessionsCommand(args, root), 0);
    return log.mock.calls.map(call => call.arguments.join(' ')).join('\n');
  };
  const { id, append } = await store.create(start(root));
  await append(makeEvent('turn.start', base(id, 1), { prompt: 'First turn' }));
  assert.equal(JSON.parse(await run('list', '--json'))[0].id, id);
  assert.match(await run('list'), new RegExp(id));
  assert.equal(JSON.parse(await run('show', id, '--json')).meta.title, 'First turn');
  assert.match(await run('show', id), /First turn/);
  assert.equal(JSON.parse(await run('export', id)).format, 'flakeledger-session/1');
  await run('export', id, '--out', 'bundle.json');
  const imported = await run('import', 'bundle.json');
  assert.match(await run('delete', imported), new RegExp(imported));
  assert.match(await run('verify', id), /PASS 2 events/);
  const path = ledger(root, id);
  writeFileSync(path, readFileSync(path, 'utf8').replace('First turn', 'Altered turn'));
  log.mock.resetCalls();
  assert.equal(await sessionsCommand(['verify', id, '--json'], root), 1);
  assert.equal(JSON.parse(log.mock.calls[0]!.arguments[0]).firstBadSeq, 2);
  await assert.rejects(sessionsCommand(['import', '../outside.json'], root), /Invalid path/);
  await assert.rejects(sessionsCommand(['list', id], root), /Invalid sessions arguments/);
  await assert.rejects(sessionsCommand(['unknown', id], root), /Unknown sessions command/);
});

test('sessions CLI verify exits zero for valid ledgers and one for broken ledgers', async t => {
  const { store, root, env } = data(t);
  const { id, append } = await store.create(start(root));
  await append(makeEvent('turn.start', base(id, 1), { prompt: 'First turn' }));
  const run = (...args: string[]) => spawnSync(node, [cli, ...args], { cwd: root, env, encoding: 'utf8' });
  const sessions = (...args: string[]) => run('sessions', ...args);
  assert.match(run('--help').stdout, /sessions show\|verify/);
  assert.equal(sessions('verify', '../outside').status, 2);
  const pass = sessions('verify', id);
  assert.equal(pass.status, 0, pass.stderr);
  assert.match(pass.stdout, /PASS 2 events/);
  const path = ledger(root, id);
  writeFileSync(path, readFileSync(path, 'utf8').replace('First turn', 'Altered turn'));
  const failure = sessions('verify', id);
  assert.equal(failure.status, 1, failure.stderr);
  assert.match(failure.stdout, /first bad seq 2/);
  const json = sessions('verify', id, '--json');
  assert.equal(json.status, 1);
  assert.equal(JSON.parse(json.stdout).firstBadSeq, 2);
});

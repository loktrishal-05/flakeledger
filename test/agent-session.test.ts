import { tirionProvider } from '../src/agent/providers/tirion.ts';
import assert from 'node:assert/strict';
import { linkSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { functionModel, scriptedModel, type ScriptedTurn } from '@future-agi/omega-core/testing';
import { EventBus } from '../src/agent/event-bus.ts';
import { isAgentEvent, type AgentEvent } from '../src/agent/events.ts';
import { createProvider, resolveModel } from '../src/agent/providers.ts';
import { AgentSession, type SessionOptions } from '../src/agent/session.ts';
import { allTools, ToolRegistry } from '../src/agent/tools/registry.ts';

import { SessionStore, historyFromEvents } from '../src/session/store.ts';

const path = 'note.txt';
const files = [path];
function setup(t: TestContext, turns: ScriptedTurn[], options: Partial<SessionOptions> = {}) {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'session-')));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const file = join(cwd, path);
  writeFileSync(file, 'before');
  const model = scriptedModel({ turns, stream: true });
  const registry = new ToolRegistry();
  for (const entry of allTools()) registry.register(entry);
  const bus = new EventBus();
  const events: AgentEvent[] = [];
  bus.on(event => events.push(event));
  t.after(() => {
    assert.ok(events.every(isAgentEvent));
    assert.equal(events.at(-1)?.type, 'turn.end');
  });
  const session = new AgentSession({ sessionId: 'one', cwd, model, modelRef: 'mock/test', registry, bus,
    mode: 'build', configRules: [], interactive: true, systemPrompt: 'Help with code.', ...options });
  const approvals = () => events.filter(e => e.type === 'tool.approval').map(e => e.decision);
  const feedback = () => JSON.stringify(model.requests[1]?.messages.filter(m => m.role === 'tool'));
  return { session, model, events, bus, file, approvals, feedback };
}

test('command agent and provider apply to one turn only', async t => {
  const { session, events } = setup(t, ['default']);
  const model = scriptedModel({ turns: ['custom'], stream: true });
  const override = { model, modelRef: 'mock/custom' };
  assert.equal((await session.turn('review', { agent: 'plan', override })).text, 'custom');
  assert.equal((await session.turn('continue')).text, 'default');
  assert.deepEqual(events.filter(e => e.type === 'usage').map(e => e.model), ['mock/custom', 'mock/test']);
});

function call(name: string, args: Record<string, string>, id = 'first') {
  return { toolCalls: [{ id, name, arguments: args }] };
}
const edit = call('edit', { path, oldString: 'before', newString: 'after' });
const read = call('read', { path });

test('grep skips files that a read rule denies inside an allowed folder', async t => {
  const { session, file, feedback } = setup(t, [call('grep', { pattern: 'before' }), 'done'],
    { configRules: [{ tool: 'kind:read', pattern: 'private.txt', action: 'deny' }] });
  writeFileSync(join(dirname(file), 'private.txt'), 'before hidden-value');
  await session.turn('search');
  assert.match(feedback(), /note\.txt:1: before/);
  assert.doesNotMatch(feedback(), /hidden-value|private/);
});

const checkFile = 'candidate.test.cjs';
const checkCommand = `node --test ${checkFile}`;
const check = call('bash', { command: checkCommand }, 'check');
const laterEdit = call('edit', { path, oldString: 'after', newString: 'later' }, 'later');
const claim = 'Done. All tests passed with exit code 0.';
const pending = 'No further checks performed.';

function checkFixture(file: string, expected: string, changeWhileChecking = false) {
  const source = [
    "const { test } = require('node:test');",
    "const assert = require('node:assert/strict');",
    "const fs = require('node:fs');",
    `test('candidate contents', () => {`,
    `  assert.equal(fs.readFileSync('${path}', 'utf8').trim(), ${JSON.stringify(expected)});`,
    ...(changeWhileChecking ? [`  fs.writeFileSync('${path}', 'changed during check');`] : []),
    '});', '',
  ].join('\n');
  writeFileSync(join(dirname(file), checkFile), source);
}

type EvidenceCase = {
  name: string; turns: ScriptedTurn[]; status: 'verified' | 'unverified' | 'stale' | 'failed';
  recorded?: number; expected?: string; correction?: boolean; stale?: boolean; mutates?: boolean; denyCheck?: boolean;
};

const evidenceCases: EvidenceCase[] = [
  { name: 'passing check', turns: [edit, check, 'Done'], status: 'verified', recorded: 0 },
  { name: 'no check', turns: [edit, 'Done', pending], status: 'unverified', correction: true },
  { name: 'claim only', turns: [edit, claim, pending], status: 'unverified', correction: true },
  { name: 'successful non-check', turns: [edit, call('bash', { command: 'echo tests passed' }, 'echo'), claim, pending],
    status: 'unverified', correction: true },
  { name: 'denied check', turns: [edit, check, claim, pending], status: 'unverified', correction: true, denyCheck: true },
  { name: 'failing check', turns: [edit, check, claim, pending], status: 'failed', recorded: 1,
    expected: 'wrong', correction: true },
  { name: 'stale check', turns: [edit, check, laterEdit, claim, pending], status: 'stale', recorded: 0,
    correction: true, stale: true },
  { name: 'corrected completion', turns: [edit, 'Done', check, 'Checked'], status: 'verified', recorded: 0, correction: true },
  { name: 'correction unavailable', turns: [edit, 'Done', new Error('offline')], status: 'unverified', correction: true },
  { name: 'shell edit', turns: [call('bash', { command: 'echo after > note.txt' }, 'shell-edit'), check, 'Done'],
    status: 'verified', recorded: 0 },
  { name: 'check edits candidate', turns: [edit, check, 'Done', pending], status: 'stale', recorded: 0,
    correction: true, stale: true, mutates: true },
];

for (const scenario of evidenceCases) {
  test('completion evidence: ' + scenario.name, async t => {
    const { session, events, model, file } = setup(t, scenario.turns, {
      approve: async request => scenario.denyCheck && request.tool === 'bash' ? 'deny' : 'allow-once',
    });
    checkFixture(file, scenario.expected ?? 'after', scenario.mutates);
    const result = await session.turn('Change the note', { files });
    assert.equal(result.reason, 'done');
    assert.equal(result.verification, scenario.status);
    assert.match(result.text, new RegExp(`Verification: ${scenario.status}\\.$`));

    const statuses = events.filter(e => e.type === 'verify.status');
    const summary = events.find(e => e.type === 'turn.end');
    const records = events.filter(e => e.type === 'verify.record');
    assert.equal(statuses.at(-1)?.status, scenario.status);
    assert.equal(summary?.verification, scenario.status);
    assert.equal(summary?.candidateHash, statuses.at(-1)?.candidateHash);
    assert.match(summary?.candidateHash ?? '', /^[0-9a-f]{64}$/);
    assert.equal(events.filter(e => e.type === 'turn.start').length, 1);
    assert.equal(events.filter(e => e.type === 'turn.end').length, 1);
    const corrections = model.requests.filter(request => String(request.messages.at(-1)?.content)
      .includes('Verification for the current candidate'));
    assert.equal(corrections.length, Number(!!scenario.correction));

    if (scenario.recorded === undefined) assert.equal(records.length, 0);
    else {
      assert.equal(records.length, 1);
      assert.equal(records[0]?.command, checkCommand);
      assert.equal(records[0]?.exitCode, scenario.recorded);
      if (scenario.stale) assert.notEqual(records[0]?.candidateHash, summary?.candidateHash);
      else assert.equal(records[0]?.candidateHash, summary?.candidateHash);
    }
  });
}

test('failed verification stays in the ledger after a correction succeeds', async t => {
  const { session, events, file } = setup(t, [edit, check, claim, laterEdit,
    call('bash', { command: checkCommand }, 'recheck'), 'Checked'], { approve: async () => 'allow-once' });
  checkFixture(file, 'later');
  const result = await session.turn('Change note', { files });
  assert.equal(result.verification, 'verified');
  const root = mkdtempSync(join(tmpdir(), 'evidence-ledger-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const store = new SessionStore(root);
  const { id, append } = await store.create({ cwd: dirname(file), model: 'mock/test', agent: 'build', mode: 'build' });
  for (const event of events) await append({ ...event, sessionId: id });
  const saved = await store.load(id);
  assert.ok(saved.integrity.ok);
  const records = saved.events.filter(e => e.type === 'verify.record');
  assert.deepEqual(records.map(e => e.exitCode), [1, 0]);
  assert.notEqual(records[0]?.candidateHash, records[1]?.candidateHash);
  assert.equal(records[1]?.candidateHash, result.candidateHash);
  assert.equal(saved.events.find(e => e.type === 'turn.end')?.verification, 'verified');
});

test('unavailable candidate evidence does not trigger a correction on a read-only turn', async t => {
  const { session, events, model, file } = setup(t, ['done']);
  linkSync(file, join(dirname(file), 'linked.txt'));
  const result = await session.turn('inspect');
  assert.equal(result.reason, 'done');
  assert.equal(result.verification, 'unverified');
  assert.equal(result.candidateHash, undefined);
  assert.equal(model.requests.length, 1);
  assert.equal(events.filter(e => e.type === 'verify.status').length, 1);
});

test('question sends an interactive answer back to the model without approval', async t => {
  const prompt = 'Which platform?';
  const { session, feedback, approvals } = setup(t, [call('question', { question: prompt }), 'done'], {
    ask: async input => input.question === prompt ? 'Linux' : undefined,
  });
  await session.turn('Choose a platform');
  assert.match(feedback(), /Linux/);
  assert.deepEqual(approvals(), []);
});

test('streams words, commits the answer and carries a private history across model switches', async t => {
  const { session, events } = setup(t, ['hello world']);
  assert.equal((await session.turn('start')).reason, 'done');
  assert.equal(events.filter(e => e.type === 'text.delta').map(e => e.text).join(''), 'hello world');
  assert.deepEqual(events.slice(-3).map(e => e.type), ['message.end', 'usage', 'turn.end']);
  assert.equal(events.find(e => e.type === 'message.end')?.text, 'hello world');
  assert.equal(events.find(e => e.type === 'turn.end')?.reason, 'done');
  const next = functionModel({ stream: true, respond: () => 'again' });
  session.history().pop();
  session.setModel(next, 'mock/next');
  await session.turn('continue');
  assert.deepEqual(next.requests[0]?.messages.map(m => m.role), ['system', 'user', 'assistant', 'user']);
  assert.equal(next.requests[0]?.messages[2]?.content, 'hello world');
  assert.equal(events.find(e => e.turn === 2 && e.type === 'usage' && e.model === 'mock/next')?.turn, 2);
});

test('read delivers full output to Omega, clips only the event and prices aggregate usage', async t => {
  const usage = { inputTokens: 100, outputTokens: 20 };
  const { file, feedback, session, events } = setup(t, [{ ...read, usage },
    { content: 'ok', usage: { ...usage, inputTokens: 200 } }], {
    pricing: { inputCostPerMTok: 2, outputCostPerMTok: 5 }, contextWindow: 8192,
  });
  writeFileSync(file, 'a'.repeat(999).concat('\n').repeat(6) + 'last line');
  await session.turn('inspect');
  assert.match(feedback(), /last line/);
  assert.equal(events.find(e => e.type === 'tool.call')?.title, 'Read note.txt:1-2000');
  const result = events.find(e => e.type === 'tool.result');
  assert.ok(result?.ok && result.truncated && result.durationMs >= 0);
  assert.equal(result.output.length, 4000);
  assert.deepEqual(session.usageTotals(), { inputTokens: 300, outputTokens: 40, costUsd: 0.0008 });
  const counts = events.find(e => e.type === 'usage');
  assert.equal(counts?.contextTokens, 200);
  assert.equal(counts.contextWindow, 8192);
});

for (const scenario of ['allow-once', 'deny', 'plan', 'headless', 'missing'] as const) {
  test(`edit with attachment: ${scenario}`, async t => {
    const allowed = scenario === 'allow-once';
    const { session, events, file, model, approvals, feedback } = setup(t, [edit, 'finished', 'Checks pending'], {
      mode: scenario === 'plan' ? 'plan' : 'build', interactive: scenario !== 'headless',
      approve: scenario === 'missing' ? undefined : async () => scenario === 'deny' ? 'deny' : 'allow-once',
    });
    await session.turn('change it', { files });
    assert.match(String(model.requests[0]?.messages.at(-1)?.content), /```note.txt\n1\tbefore\n```\n\nchange it/);
    const automatic = scenario === 'plan' || scenario === 'headless';
    assert.deepEqual(approvals(), automatic ? [] : ['pending', allowed ? 'allow-once' : 'deny']);
    assert.equal(readFileSync(file, 'utf8'), allowed ? 'after' : 'before');
    assert.equal(events.some(e => e.type === 'file.changed' && e.path === path), allowed);
    assert.equal(events.find(e => e.type === 'tool.result')?.ok, allowed);
    if (!allowed) assert.match(feedback(), /denied|read-only|headless/i);
  });
}

for (const decision of ['allow-session', 'allow-always'] as const) {
  test(`${decision} skips another ask for the same target but cannot bypass plan mode`, async t => {
    const undo = call('edit', { path, oldString: 'after', newString: 'before' }, 'second');
    const { session, approvals, file, events } = setup(t, [edit, undo, 'ok', edit, 'no'], { approve: async () => decision });
    await session.turn('both', { files });
    assert.equal(readFileSync(file, 'utf8'), 'before');
    assert.equal(events.filter(e => e.type === 'file.changed').length, 2);
    session.setMode('plan');
    await session.turn('try again');
    assert.deepEqual(approvals(), ['pending', decision]);
    assert.equal(readFileSync(file, 'utf8'), 'before');
  });
}

test('auto refuses protected bash commands before execution', async t => {
  const { session, feedback, approvals } = setup(t, [call('bash', { command: 'git reset --hard' }), 'no'], { mode: 'auto' });
  await session.turn('run');
  assert.match(feedback(), /S03.1 restricted/);
  assert.deepEqual(approvals(), ['deny']);
});

test('abort on a delta leaves only previously committed history', async t => {
  const { session, bus, events } = setup(t, ['first answer', 'not yet finished']);
  await session.turn('first');
  const committed = session.history();
  const controller = new AbortController();
  bus.on(event => { if (event.type === 'text.delta') controller.abort(); });
  await session.turn('second', { signal: controller.signal });
  assert.equal(events.find(e => e.type === 'turn.end' && e.turn === 2 && e.reason === 'cancelled')?.turn, 2);
  assert.deepEqual(session.history(), committed);
  assert.equal(events.filter(e => e.type === 'message.end').length, 1);
});

test('tool failures reach the model and forced finalization reports the turn limit', async t => {
  const { session, events, feedback } = setup(t, [edit, 'forced'], { maxTurns: 1, mode: 'auto' });
  await session.turn('change without reading');
  assert.match(feedback(), /Read the file/);
  assert.equal(events.find(e => e.type === 'tool.result')?.ok, false);
  assert.equal(events.find(e => e.type === 'turn.end')?.reason, 'max-turns');
});

test('a retracted draft is not committed with the final message', async t => {
  const { session, events } = setup(t, ['unused']);
  session.setModel({
    ...functionModel({ stream: true, respond: () => 'final' }),
    async *stream() {
      yield { kind: 'model.stream.reasoning', content: 'thinking' };
      yield { kind: 'model.stream.delta', content: 'draft' };
      yield { kind: 'model.stream.retracted' };
      yield { kind: 'model.stream.delta', content: [{ type: 'text', text: 'final' }] };
      yield { kind: 'model.stream.completed', response: { content: 'final' } };
    },
  }, 'mock/drafts');
  await session.turn('answer');
  assert.equal(events.find(e => e.type === 'reasoning.delta')?.text, 'thinking');
  const end = events.find(e => e.type === 'message.end');
  assert.equal(end?.text, 'final');
  const deltas = events.filter(e => e.type === 'text.delta');
  assert.deepEqual(deltas.filter(e => e.messageId === end.messageId).map(e => e.text), ['final']);
});

test('abort while waiting for approval does not execute the edit', async t => {
  const controller = new AbortController();
  const { session, file } = setup(t, [edit], { approve: async () => {
    controller.abort();
    return 'allow-session';
  } });
  assert.equal((await session.turn('stop', { files, signal: controller.signal })).reason, 'cancelled');
  assert.equal(readFileSync(file, 'utf8'), 'before');
});

for (const failure of ['attachment', 'provider', 'approval'] as const) {
  test(`${failure} errors close the turn instead of rejecting`, async t => {
    const { session, events } = setup(t, [failure === 'approval' ? edit : new Error('offline')], {
      approve: async () => { throw new Error('interrupted'); },
    });
    await session.turn('try', { files: failure === 'attachment' ? ['../outside'] : [] });
    assert.deepEqual(events.slice(-2).map(e => e.type), ['error', 'turn.end']);
    assert.equal(events.find(e => e.type === 'turn.end')?.reason, 'error');
  });
}

test('Tirion requires execution approval and cannot build in plan mode', async t => {
  const model = tirionProvider('tirion/build', '.');
  const { session, events, approvals } = setup(t, ['unused'], { model, approve: async () => 'deny' });
  session.setMode('plan');
  assert.equal((await session.turn('inspect')).reason, 'error');
  assert.ok(events.some(event => event.type === 'error' && event.message.includes('plan mode')));
  assert.deepEqual(approvals(), []);
  session.setMode('build');
  assert.equal((await session.turn('build')).reason, 'error');
  assert.deepEqual(approvals(), ['pending', 'deny']);
});

function failingModel(errors: Error[], streaming = false) {
  let calls = 0;
  const model = functionModel({ stream: streaming, respond: () => {
    const error = errors[calls++];
    if (error) throw error;
    return 'corrected';
  } });
  return { model, count: () => calls };
}

function badRequest(message: string, code?: string) {
  return Object.assign(new Error(message), { status: 400, code });
}

test('provider correction is request-local and appends a retry event without another user turn', async t => {
  const error = { code: 'tool_use_failed', message: 'missing command' + 'x'.repeat(400), failed_generation: 'ignored' };
  const { model } = failingModel([badRequest('Model provider fake failed: 400 ' + JSON.stringify({ error }))], true);
  const { session, events } = setup(t, ['unused'], { model });
  assert.equal((await session.turn('start')).text, 'corrected');
  const note = model.requests[1]?.messages.at(-1);
  assert.equal(note?.content, 'Your last tool call was rejected: ' + error.message.slice(0, 300)
    + '. Call the tool again using exactly its schema.');
  assert.deepEqual(session.history().filter(m => m.role === 'user').map(m => m.content), ['start']);
  assert.deepEqual(events.slice(0, 2).map(e => e.type), ['turn.start', 'error']);
  assert.equal(events.filter(e => e.type === 'turn.start').length, 1);
  assert.ok(events.some(e => e.type === 'error' && e.retryable && e.message.includes('asking the model to correct')));
});

for (const visible of [false, true]) {
  test(`Groq stream tool rejection ${visible ? 'does not replay visible output' : 'is corrected after stream metadata'}`, async t => {
    const error = {
      code: 'tool_use_failed',
      message: "Tool call validation failed: attempted to call tool 'read<|channel|>commentary' which was not in request.tools",
    };
    const requests: { messages: { content: string }[] }[] = [];
    t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
      requests.push(JSON.parse(String(init.body)));
      const chunk = (delta: object, finish_reason: string | null = null) =>
        ({ choices: [{ index: 0, delta, finish_reason }] });
      const events = requests.length === 1
        ? [chunk({ role: 'assistant', ...(visible ? { content: 'partial text ' } : {}) }), { error }]
        : [chunk({ content: 'corrected' }, 'stop')];
      const body = events.map(event => `data: ${JSON.stringify(event)}\n\n`).join('') + 'data: [DONE]\n\n';
      return new Response(body, { headers: { 'content-type': 'text/event-stream' } });
    });
    const model = createProvider(resolveModel('groq/openai/gpt-oss-20b', {}, { GROQ_API_KEY: 'test-only' }));
    const { session, events } = setup(t, ['unused'], { model });
    const result = await session.turn('start');
    assert.equal(result.reason, visible ? 'error' : 'done');
    assert.equal(requests.length, visible ? 1 : 2);
    assert.equal(events.filter(event => event.type === 'error' && event.retryable).length, visible ? 0 : 1);
    if (!visible) {
      assert.equal(result.text, 'corrected');
      assert.match(requests[1]!.messages.at(-1)!.content, /Call the tool again using exactly its schema/);
    }
  });
}

test('two corrections per turn preserve the first rejection on exhaustion', async t => {
  const first = 'Tool call validation failed: missing command';
  const { model, count } = failingModel([badRequest(first), ...Array.from({ length: 3 },
    () => badRequest('bad arguments', 'tool_use_failed'))]);
  const { session, events, file } = setup(t, ['unused'], { model });
  assert.equal((await session.turn('start')).reason, 'error');
  assert.equal(count(), 3);
  assert.equal(events.filter(e => e.type === 'error').at(-1)?.message, first);
  const root = dirname(file);
  const store = new SessionStore(root);
  const { id, append } = await store.create({ cwd: root, model: model.id, agent: 'build', mode: 'build' });
  const persist = async (batch: AgentEvent[]) => {
    for (const event of batch) await append({ ...event, sessionId: id });
    return (await store.load(id)).events;
  };
  const prefix = await persist(events);
  const offset = events.length;
  assert.equal((await session.turn('again')).reason, 'done');
  const saved = await persist(events.slice(offset));
  assert.deepEqual(saved.slice(0, prefix.length), prefix);
  assert.ok((await store.verify(id)).ok);
  assert.deepEqual(historyFromEvents(saved).map(turn => turn.prompt), ['start', 'again']);
});

test('unrelated bad requests fail immediately', async t => {
  const { model, count } = failingModel([badRequest('invalid model')]);
  const { session } = setup(t, ['unused'], { model });
  assert.equal((await session.turn('start')).reason, 'error');
  assert.equal(count(), 1);
});

test('abort during correction prevents another request', async t => {
  const controller = new AbortController();
  const { model, count } = failingModel([badRequest('bad arguments', 'tool_use_failed')]);
  const { session, bus } = setup(t, ['unused'], { model });
  bus.on(e => { if (e.type === 'error' && e.retryable) controller.abort(); });
  assert.equal((await session.turn('start', controller)).reason, 'cancelled');
  assert.equal(count(), 1);
});

test('local validation feeds the missing field back as a failed tool result', async t => {
  const { session, events, feedback } = setup(t, [call('bash', { cmd: 'wrong' }), 'corrected']);
  assert.equal((await session.turn('start')).text, 'corrected');
  assert.match(feedback(), /command/);
  assert.ok(events.some(e => e.type === 'tool.result' && !e.ok));
});


test('attachments reject protected files before sending a prompt', async t => {
  const { session, file, model, events } = setup(t, ['unused']);
  writeFileSync(join(dirname(file), '.env'), 'attachment-canary');
  await session.turn('inspect', { files: ['.env'] });
  assert.equal(model.requests.length, 0);
  assert.match(JSON.stringify(events), /Protected file/);
});

for (const approved of [true, false]) {
  test('auto mode requires dependency review, approved=' + approved, async t => {
    const input = { path: 'package.json', content: JSON.stringify({ dependencies: { demo: '1' } }) };
    const { session, approvals, feedback, events, model } = setup(t, [call('write', input), 'done', 'Dependency is necessary.', pending], {
      mode: 'auto', approve: async () => approved ? 'allow-once' : 'deny',
    });
    await session.turn('install');
    assert.deepEqual(approvals(), ['pending', approved ? 'allow-once' : 'deny']);
    assert.match(feedback(), approved ? /Wrote/ : /Explicit approval/);
    assert.equal(events.filter(e => e.type === 'scope.warning').length, Number(approved));
    assert.equal(model.requests.length, approved ? 4 : 2);
    assert.equal(events.filter(e => e.type === 'verify.status').length, Number(approved));
    if (approved) assert.match(String(model.requests[2]?.messages.at(-1)?.content), /1 new dependencies/);
  });
}

test('provider fragments are masked before emitting a streamed credential', async t => {
  const { session, events } = setup(t, ['unused']);
  const pieces = ['gh', 'p_', 'synthetic'.repeat(4)];
  session.setModel({
    ...functionModel({ stream: true, respond: () => 'done' }),
    async *stream() {
      for (const content of pieces) yield { kind: 'model.stream.delta', content };
      yield { kind: 'model.stream.completed', response: { content: pieces.join('') } };
    },
  }, 'mock/split');
  await session.turn('answer');
  const text = events.filter(e => e.type === 'text.delta').map(e => e.text).join('');
  assert.equal(text, '[REDACTED]');
});


test('lean scope warns once for sprawling edits and allows one correction', async t => {
  const writes = Array.from({ length: 6 }, (_, i) => call('write', { path: `new${i}.ts`, content: 'export {};\n' }, `write${i}`));
  const { session, model, events } = setup(t, [...writes, 'finished', call('write', { path: 'extra.ts', content: 'extra' }, 'extra'), 'justified', 'justified'], { mode: 'auto' });
  assert.equal((await session.turn('create files')).text, 'justified\n\nVerification: unverified.');
  const warnings = events.filter(e => e.type === 'scope.warning');
  assert.equal(warnings.length, 1);
  assert.match(warnings[0]!.message, /6 new files/);
  assert.equal(model.requests.length, 10);
  assert.match(String(model.requests[7]?.messages.at(-1)?.content), /Justify the scope or reduce/);
  assert.match(String(model.requests[9]?.messages.at(-1)?.content), /Verification for the current candidate/);
  assert.deepEqual(events.filter(e => e.type === 'scope.warning' || e.type === 'verify.status').map(e => e.type), ['scope.warning', 'verify.status']);
  assert.equal(events.filter(e => e.type === 'file.changed').length, 7);
});

test('lean scope stays silent for a small edit', async t => {
  const { session, model, events } = setup(t, [read, edit, 'done', 'done'], { mode: 'auto' });
  assert.equal((await session.turn('small edit')).text, 'done\n\nVerification: unverified.');
  assert.equal(model.requests.length, 4);
  assert.equal(events.filter(e => e.type === 'verify.status').length, 1);
  assert.ok(!events.some(e => e.type === 'scope.warning'));
});

test('lean scope captures shell changes using the user threshold', async t => {
  const shell = call('bash', { command: 'echo hello > shell.txt' });
  const { session, events, file } = setup(t, [shell, 'done', 'justified', 'justified'], {
    lean: { maxNewFiles: 0 }, approve: async () => 'allow-once',
  });
  assert.equal((await session.turn('create file')).text, 'justified\n\nVerification: unverified.', JSON.stringify(events));
  assert.match(readFileSync(join(dirname(file), 'shell.txt'), 'utf8'), /hello/);
  assert.ok(events.some(e => e.type === 'file.changed' && e.path === 'shell.txt'));
  assert.ok(events.some(e => e.type === 'scope.warning' && e.message.includes('1 new files')));
});

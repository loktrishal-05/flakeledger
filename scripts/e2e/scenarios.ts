import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { canonicalDir, cleanupTemp } from '../../src/cleanup.ts';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { resolveExecutable } from '../../src/exec-path.ts';
import { decodeEvents } from '../../src/agent/events.ts';
import { webfetch } from '../../src/agent/tools/webfetch.ts';
import pkg from '../../package.json' with { type: 'json' };

const root = realpathSync(mkdtempSync(join(tmpdir(), 'flake-e2e-')));
let cwd = join(root, 'project');
const node = resolveExecutable(process.execPath);
const repo = resolve(import.meta.dirname, '../..');
const env = {
  PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, PATHEXT: process.env.PATHEXT,
  HOME: root, USERPROFILE: root, TEMP: root, TMP: root,
  FLAKELEDGER_CONFIG_DIR: root, FLAKELEDGER_DATA_DIR: join(root, 'data'),
  FLAKELEDGER_TIRION: node, GIT_CONFIG_NOSYSTEM: '1',
  // The scenarios run in a throwaway project that this script wrote itself, so trusting it is correct.
  FLAKELEDGER_TRUST_PROJECT: '1',
};

function run(exe: string, args: string[], input = '') {
  return execFileSync(resolveExecutable(exe), args, {
    // ponytail: per-step budget sized for loaded Windows CI/laptops (steps take ~1-10 s); the 480 s test budget still bounds the whole script.
    cwd, env, input, encoding: 'utf8', timeout: 90000, windowsHide: true,
  });
}

function cli(args: string[], input = '') {
  // Keep doctor's optional public gate probe offline even outside Docker.
  const offline = args[0] === 'doctor'
    ? ['--import', 'data:text/javascript,globalThis.fetch=async()=>{throw Error("offline")}'] : [];
  return run(node, [...offline, join(repo, 'bin/flakeledger.ts'), ...args], input);
}

function configure(mcp = {}) {
  writeFileSync(join(root, 'config.json'), JSON.stringify({
    model: 'scripted/offline', providers: { scripted: { type: 'scripted', script: '../turns.json' } }, mcp,
  }));
}

const path = 'note.txt';
const note = join(cwd, path);
const contents = () => readFileSync(note, 'utf8');
function script(oldString: string, newString: string) {
  const calls = [['read', { path }], ['edit', { path, oldString, newString }]] as const;
  const turns = calls.map(([name, args]) => ({ toolCalls: [{ id: name, name, arguments: args }] }));
  writeFileSync(join(root, 'turns.json'), JSON.stringify([...turns, 'finished']));
}

function execute(mode: string) {
  const { events, errors } = decodeEvents(cli(['exec', 'change note', '--mode', mode, '--json']));
  assert.deepEqual(errors, []);
  assert.equal(events[0]?.type, 'session.start');
  assert.equal(events.at(-1)?.type, 'turn.end');
  return events;
}

let id = '';
function sessions(...args: string[]) {
  return cli(['sessions', ...args]).trim();
}

function roundTrip() {
  assert.ok(id);
  assert.ok(JSON.parse(sessions('list', '--json')).some((s: { id: string }) => s.id === id));
  const inspect = (key: string) => {
    assert.equal(JSON.parse(sessions('verify', key, '--json')).ok, true);
    return JSON.parse(sessions('show', key, '--json')).events;
  };
  const original = inspect(id);
  const file = 'bundle.json';
  sessions('export', id, '--out', file);
  const imported = sessions('import', file);
  assert.notEqual(imported, id);
  const transcript = (events: { type: string }[]) => events.map(e => e.type);
  assert.deepEqual(transcript(inspect(imported)), transcript(original));
}

async function blockedUrls() {
  const ctx = { cwd, signal: new AbortController().signal, sessionId: 'offline', readFiles: new Map<string, string>() };
  for (const [url, reason] of [
    ['http://127.0.0.1/', /Private (host|address) refused/],
    ['file:///example', /Only HTTP and HTTPS/],
  ] as const) {
    await assert.rejects(async () => webfetch.execute({ url }, ctx), reason);
  }
}

const checks: [string, () => void | Promise<void>][] = [
  ['version, help, doctor', () => {
    assert.equal(cli(['--version']).trim(), pkg.version);
    assert.match(cli(['--help']), /Usage: flakeledger/);
    assert.match(cli(['doctor']), /PASS git available/);
  }],
  ['plan refuses edit', () => {
    script('before', 'after');
    const events = execute('plan');
    assert.ok(events.some(e => e.type === 'tool.result' && e.callId === 'edit' && !e.ok
      && /not permitted|read-only/.test(e.output)));
    assert.equal(contents(), 'before');
  }],
  ['auto edit and JSONL', () => {
    script('before', 'after');
    const events = execute('auto');
    assert.equal(contents(), 'after');
    id = events[0]!.sessionId;
  }],
  ['session round trip', roundTrip],
  ['undo', () => {
    script('after', 'temporary');
    const output = cli(['--plain', '--mode', 'auto'], 'change note\n/undo\n/exit\n');
    assert.match(output, /undo turn .*note\.txt/);
    assert.equal(contents(), 'after');
  }],
  ['plain pipe', () => {
    writeFileSync(join(root, 'turns.json'), JSON.stringify(['\x1b[31mhello']));
    const output = cli(['--plain'], 'greet\n/exit\n');
    assert.match(output, /hello/);
    assert.ok(!output.includes('\x1b'));
  }],
  ['bash completion', () => {
    const source = cli(['completion', 'bash']);
    assert.match(source, /complete .*flakeledger/);
    run('bash', ['-n'], source);
  }],
  ['MCP stdio', () => {
    copyFileSync(join(repo, 'test/fixtures/mcp-echo.ts'), join(cwd, 'echo.ts'));
    configure({ sample: { type: 'local', command: ['node', 'echo.ts'] } });
    assert.ok(JSON.parse(cli(['mcp', 'list', '--json']))[0].toolNames.includes('sample_echo'));
  }],
  ['webfetch restrictions', blockedUrls],
];

try {
  mkdirSync(cwd);
  cwd = canonicalDir(cwd);
  run('git', ['init', '-q']);
  writeFileSync(note, 'before');
  configure();
  console.log('STATUS  SCENARIO');
  for (const [name, check] of checks) {
    try {
      await check();
      console.log('PASS    ' + name);
    } catch (error) {
      console.log('FAIL    ' + name);
      console.error(error);
      process.exitCode = 1;
    }
  }
} finally {
  await cleanupTemp(root);
}

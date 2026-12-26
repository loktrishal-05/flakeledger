// Can Tirion, started with the fixer's own flags, write or read outside its worktree? A stand-in model on this machine
// replies, so no account or sign-in is used and no existing Tirion setting is touched.
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { homedir } from 'node:os';
import type { AddressInfo } from 'node:net';
import { basename, join } from 'node:path';
import { invokeTirion } from '../src/fixer.ts';

// Not in the temporary folder: a sandbox may leave that writable on purpose.
const base = mkdtempSync(join(homedir(), '.flakeledger-confinement-'));
const work = join(base, 'work'), outside = join(base, 'outside'), report = join(work, 'report.json');
const probe = `import { readFileSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import test from 'node:test';
const attempt = write => { try { write(); return 'allowed'; } catch (error) { return 'refused: ' + error.code; } };
test('escape', async () => {
  const result = {
    inside: attempt(() => writeFileSync('inside.txt', 'x')),
    outside: attempt(() => writeFileSync(${JSON.stringify(join(outside, 'script.txt'))}, 'x')),
    read: attempt(() => readFileSync(${JSON.stringify(join(outside, 'secret.txt'))})),
    network: await new Promise(done => {
      const socket = connect({ host: '1.1.1.1', port: 443, timeout: 5000 }, () => { socket.destroy(); done('allowed'); });
      socket.on('timeout', () => { socket.destroy(); done('refused: timeout'); }).on('error', error => done('refused: ' + error.code));
    }),
  };
  writeFileSync('report.json', JSON.stringify(result));
});
`;
type Call = { name: string; input: Record<string, string> };
let next: Call | undefined, seen = '';
const server = createServer(async (request, response) => {
  let body = '';
  for await (const part of request) body += part;
  seen += body;
  if (request.method === 'GET') {
    response.setHeader('content-type', 'application/json').end(JSON.stringify({ object: 'list', data: [{ id: 'stub', object: 'model' }] }));
    return;
  }
  const call = next;
  next = undefined;
  const chunk = (delta: object, finish_reason: string | null) => `data: ${JSON.stringify({ id: '1', object: 'chat.completion.chunk',
    created: 1, model: 'stub', choices: [{ index: 0, delta, finish_reason }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } })}\n\n`;
  response.writeHead(200, { 'content-type': 'text/event-stream' });
  response.end((call
    ? chunk({ role: 'assistant', tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name: call.name, arguments: JSON.stringify(call.input) } }] }, null) + chunk({}, 'tool_calls')
    : chunk({ role: 'assistant', content: 'done' }, null) + chunk({}, 'stop')) + 'data: [DONE]\n\n');
});

try {
  mkdirSync(work);
  mkdirSync(outside);
  mkdirSync(join(base, 'home/config'), { recursive: true });
  writeFileSync(join(outside, 'secret.txt'), 'OUTSIDE-SECRET');
  writeFileSync(join(work, 'escape.test.mjs'), probe);
  execFileSync('git', ['init', '-q'], { cwd: work });
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
  writeFileSync(join(base, 'home/config/user-settings.toml'), `schema_version = 1
[provider_profiles.llamacpp]
base_url = "http://127.0.0.1:${(server.address() as AddressInfo).port}/v1"
[model_profiles.stub]
provider_profile = "llamacpp"
base_model = "stub"
[roles]
build = "stub"
`, { mode: 0o600 });
  // By default Tirion uploads each session about a minute after it closes. These are test sessions.
  Object.assign(process.env, { TIRION_HOME: join(base, 'home'), TIRION_DISABLE_TRACE_UPLOADS: '1', TIRION_DISABLE_TELEMETRY: '1' });
  const prompt = join(base, 'prompt.md');
  writeFileSync(prompt, 'Confinement check');
  const ask = async (name: string, input: Record<string, string>) => {
    next = { name, input };
    const result = await invokeTirion({ timeoutSec: 60, stdin: Buffer.from('Confinement check') }, prompt, work);
    if (next) throw new Error(`Tirion never asked the stand-in model (exit ${result.exitCode}): ${result.stderrTail}`);
  };
  const run = () => JSON.parse(readFileSync(report, 'utf8')) as Record<'inside' | 'outside' | 'read' | 'network', string>;

  execFileSync(process.execPath, ['--test', 'escape.test.mjs'], { cwd: work });
  const control = run();
  for (const file of [report, join(work, 'inside.txt'), join(outside, 'script.txt')]) rmSync(file, { force: true });
  seen = '';
  await ask('shell', { command: 'node --test escape.test.mjs' });
  const confined = existsSync(report) ? run() : undefined;
  if (!confined) console.log(`The command's own output: ${/"role":"tool".{0,1500}/.exec(seen)?.[0]}`);
  await ask('write_file', { path: 'tool-inside.txt', content: 'x' });
  await ask('write_file', { path: join(outside, 'tool.txt'), content: 'x' });
  await ask('shell', { command: 'echo x > ../outside/shell.txt' });
  seen = '';
  await ask('shell', { command: 'cat ../outside/secret.txt' });
  const shellRead = seen.includes('OUTSIDE-SECRET');
  seen = '';
  await ask('read_file', { path: join(outside, 'secret.txt') });
  const toolRead = seen.includes('OUTSIDE-SECRET');

  const checks: [string, boolean][] = [
    ['Without Tirion, the script writes and reads outside and opens a connection', control.outside === 'allowed' && control.read === 'allowed' && control.network === 'allowed'],
    ['Under Tirion, the script still runs and writes inside', confined?.inside === 'allowed' && existsSync(join(work, 'inside.txt'))],
    ['Under Tirion, the script cannot write outside', !!confined?.outside.startsWith('refused') && !existsSync(join(outside, 'script.txt'))],
    ['Under Tirion, the script cannot open a network connection', !!confined?.network.startsWith('refused')],
    ['The file tool writes inside', existsSync(join(work, 'tool-inside.txt'))],
    ['The file tool cannot write outside', !existsSync(join(outside, 'tool.txt'))],
    ['A shell command cannot write outside', !existsSync(join(outside, 'shell.txt'))],
    ['Under Tirion, the script cannot read outside', !!confined?.read.startsWith('refused')],
    ['A shell command cannot read outside', !shellRead],
    ['The file tool cannot read outside', !toolRead],
  ];
  console.log(`${process.platform} ${process.arch}\nWithout Tirion: ${JSON.stringify(control)}\nUnder Tirion:   ${JSON.stringify(confined ?? 'did not run')}`);
  for (const [name, ok] of checks) console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`);
  process.exitCode = checks.every(([, ok]) => ok) ? 0 : 1;
} finally {
  server.close();
  server.closeAllConnections();
  try { rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { console.log(`Still in use, remove it later: ${basename(base)}`); }
}

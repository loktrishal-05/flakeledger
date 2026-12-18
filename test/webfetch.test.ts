import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import test, { before, after } from 'node:test';
import { evaluate } from '../src/agent/permissions.ts';
import { convertHtml } from '../src/agent/tools/html.ts';
import { ToolRegistry, allTools } from '../src/agent/tools/registry.ts';
import { createWebfetch, webfetch } from '../src/agent/tools/webfetch.ts';

const page = `<!-- <p>hidden</p> --><style>hidden</style><h2>A &amp; B</h2><p>See <a href="/docs">here</a><br>now</p>
<ul><li>one</li></ul><ol><li>two</li></ol><pre><code>x &lt; 2</code></pre>
<table><tr><th>A</th><td>&#66;</td></tr></table><script>hidden()</script>
<blockquote><strong>bold</strong> <em>this</em></blockquote><img alt="pic" src="pic.png">`;
const server = createServer((req, res) => {
  const path = req.url!.slice(1);
  if (path === 'slow') return;
  if (Number(path)) return res.writeHead(302, { location: '/' + (Number(path) - 1) }).end();
  if (path === 'pdf') return res.writeHead(200, { 'content-type': 'application/pdf' }).end('binary');
  if (path === 'headers') return res.writeHead(200, { 'content-type': 'text/plain' })
    .end([req.headers['user-agent'], req.headers.cookie, req.headers.authorization].join('|'));
  res.setHeader('content-type', 'text/html');
  res.end(path === 'big' ? 'x'.repeat(2200000) : page);
});
let base: string;
before(async () => {
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  base = 'http://127.0.0.1:' + address.port;
});
after(() => { server.close(); server.closeAllConnections(); });

const ctx = { cwd: '.', sessionId: 'test', readFiles: new Map<string, string>(), signal: new AbortController().signal };
function local(path = '', extra = {}, signal = ctx.signal) {
  return webfetch.execute({ url: base + '/' + path, ...extra }, { ...ctx, signal, webfetch: { allowPrivate: true } });
}

test('local HTML, markdown and plain text', async () => {
  assert.ok(allTools().includes(webfetch));
  const header = `Fetched ${base}/ (200, text/html, ${Buffer.byteLength(page)} bytes)\n`;
  assert.equal((await local()).output, header + [
    '## A & B', `See [here](${base}/docs)`, 'now', '- one', '1. two', '```', 'x < 2', '```',
    '| A | B |', '> **bold** *this*', `![pic](${base}/pic.png)`,
  ].join('\n'));
  assert.equal((await local('', { format: 'html' })).output, header + page);
  assert.equal((await local('', { format: 'text' })).output, header + 'A & B\nSee here\nnow\none\ntwo\nx < 2\nA B\nbold this');
  assert.ok((await local('headers')).output.endsWith('flakeledger (+https://github.com/loktrishal-05/flakeledger)||'));
});

test('redirect and size limits, binary, timeout and cancellation', async () => {
  assert.ok((await local('5')).output.startsWith('Fetched ' + base + '/0 '));
  await assert.rejects(local('6'), /redirects/);
  const large = await local('big');
  assert.ok(large.truncated && Buffer.byteLength(large.output) <= 102400);
  assert.match(large.output, /2097152 bytes/);
  assert.match((await local('pdf')).output, /^Fetched .*application\/pdf, unknown bytes\)$/);
  await assert.rejects(local('slow', { timeoutMs: 30 }), /timeout/i);
  const controller = new AbortController();
  const pending = local('slow', {}, controller.signal);
  setTimeout(() => controller.abort(), 20);
  await assert.rejects(pending, /abort/i);
});

test('refuses unsafe schemes, credentials, private addresses and mixed DNS results', async () => {
  for (const host of ['localhost', '127.0.0.1', '[::1]', '10.1.2.3', '169.254.169.254', 'metadata.google.internal',
    '[fc00::1]', '[fe80::1]', '[::ffff:127.0.0.1]', '172.16.1.1', '192.168.2.1']) {
    await assert.rejects(webfetch.execute({ url: 'http://' + host }, ctx), /Private/);
  }
  for (const url of ['file:///x', 'ftp://example.org', 'data:,text', 'http://user@example.org']) {
    await assert.rejects(webfetch.execute({ url }, ctx), /HTTP|credentials/);
  }
  const registry = new ToolRegistry();
  registry.register(createWebfetch(async () => [{ address: '192.0.2.1' }, { address: '127.0.0.1' }]));
  assert.match((await registry.run('webfetch', { url: 'https://mixed.test' }, ctx)).output, /Private/);
});

test('redirect destination is screened before a second request', async t => {
  const mock = t.mock.method(globalThis, 'fetch', async () => Response.redirect(base));
  const tool = createWebfetch(async host => [{ address: host === 'public.test' ? '192.0.2.1' : host }]);
  await assert.rejects(tool.execute({ url: 'https://public.test' }, ctx), /Private/);
  assert.equal(mock.mock.callCount(), 1);
  await assert.rejects(tool.execute({ url: 'https://public.test' }, {
    ...ctx, webfetch: { allowPrivate: true }, allowRedirect: () => false,
  }), /not authorized/);
  assert.equal(mock.mock.callCount(), 2);
});

test('fetch permissions require explicit hosts in plan', () => {
  const request = { tool: webfetch.name, kind: webfetch.kind, target: webfetch.target({ url: 'https://docs.test/page' }) };
  for (const [mode, action] of [['plan', 'deny'], ['build', 'ask'], ['auto', 'allow']] as const) {
    assert.equal(evaluate({ ...request, mode }).action, action);
  }
  assert.equal(evaluate({ ...request, mode: 'plan', configRules: [
    { tool: 'webfetch', pattern: 'docs.test', action: 'allow' },
  ] }).action, 'allow');
});

test('seeded malformed HTML remains convertible', () => {
  let seed = 17;
  const tokens = ['<', '>', '&', 'x', '<pre>', '</ul>', '&#99999999;', '<a href="http://[">', '</a>', '<script>', '</script>'];
  for (let i = 0; i < 200; i++) {
    const html = Array.from({ length: 40 }, () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return tokens[seed % tokens.length];
    }).join('');
    assert.doesNotThrow(() => convertHtml(html, base));
  }
});

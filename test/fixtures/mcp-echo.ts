import { createInterface } from 'node:readline';

const schema = { type: 'object', properties: { text: { type: 'string' } } };
const tools = ['echo', 'slow', 'a.b', 'a/b', 'x'.repeat(70), 'x'.repeat(69) + 'y'].map(name => ({
  name, inputSchema: schema, annotations: { readOnlyHint: name !== 'slow' },
}));
const pending = new Map<number, ReturnType<typeof setTimeout>>();
const text = (text: string) => ({ type: 'text', text });
function send(id: number, result: unknown) {
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\n');
}

if (process.env.ECHO_VALUE) process.stderr.write(process.env.ECHO_VALUE);
createInterface({ input: process.stdin }).on('line', line => {
  const { id, method, params } = JSON.parse(line);
  if (method === 'initialize' && !process.argv.includes('--hang')) {
    send(id, { protocolVersion: params.protocolVersion, capabilities: { tools: {} },
      serverInfo: { name: 'echo-fixture', version: '1' } });
  } else if (method === 'tools/list') send(id, { tools });
  else if (method === 'tools/call') {
    const value = params.arguments?.text;
    if (params.name === 'slow') {
      pending.set(id, setTimeout(() => send(id, { content: [text('finished')] }), 30_000));
    } else if (value === 'mixed') {
      send(id, { content: [text('first'), { type: 'image', data: 'AA==', mimeType: 'image/png' },
        { type: 'resource', resource: { uri: 'fixture://sample', text: 'embedded' } }, text('last')] });
    } else {
      const output = value === 'secret' ? `configured=${process.env.ECHO_VALUE}`
        : value === 'pid' ? String(process.pid) : String(value ?? '');
      send(id, { isError: value === 'error', content: [text(output)] });
    }
  } else if (method === 'notifications/cancelled') {
    clearTimeout(pending.get(params.requestId));
    pending.delete(params.requestId);
  }
});

import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import { environmentSecrets, scrub } from '../../ledger.ts';
import { convertHtml } from './html.ts';
import { inputs, positive, text } from './input.ts';
import type { Tool, ToolContext } from './types.ts';
import { capOutput } from './util.ts';

type Input = { url: string; format?: 'markdown' | 'text' | 'html'; timeoutMs?: number };
type Lookup = (host: string, options: { all: true }) => Promise<{ address: string }[]>;
const limit = 2 * 1024 * 1024;
const blocked = new BlockList();
for (const [address, prefix] of [
  ['0.0.0.0', 8], ['127.0.0.0', 8], ['10.0.0.0', 8], ['172.16.0.0', 12],
  ['192.168.0.0', 16], ['169.254.0.0', 16], ['100.64.0.0', 10],
] as const) blocked.addSubnet(address, prefix);
blocked.addSubnet('::', 127, 'ipv6');
blocked.addSubnet('fc00::', 7, 'ipv6');
blocked.addSubnet('fe80::', 10, 'ipv6');

function parse(value: string, base?: URL) {
  const url = new URL(value, base);
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Only HTTP and HTTPS are supported');
  if (url.username || url.password) throw new Error('URL credentials are forbidden');
  return url;
}

function privateAddress(address: string) {
  const family = isIP(address);
  return !family || blocked.check(address, family === 6 ? 'ipv6' : 'ipv4');
}

async function checkHost(url: URL, resolve: Lookup, signal: AbortSignal) {
  const hostname = url.hostname.replace(/^\[|\]$/g, '');
  const host = hostname.replace(/\.$/, '');
  if (['localhost', 'metadata.google.internal'].includes(host) || host.endsWith('.localhost')) {
    throw new Error('Private host refused');
  }
  const stopped = Promise.withResolvers<never>();
  const abort = () => stopped.reject(signal.reason);
  signal.addEventListener('abort', abort, { once: true });
  try {
    const records = await Promise.race([resolve(hostname, { all: true }), stopped.promise]);
    if (!records.length || records.some(record => privateAddress(record.address))) throw new Error('Private address refused');
  } finally {
    signal.removeEventListener('abort', abort);
  }
}

async function request(start: URL, ctx: ToolContext, signal: AbortSignal, resolve: Lookup) {
  let url = start;
  for (let redirects = 0; redirects <= 5; redirects++) {
    signal.throwIfAborted();
    if (ctx.webfetch?.allowPrivate !== true) await checkHost(url, resolve, signal);
    if (url.hostname !== start.hostname && ctx.allowRedirect?.(url.hostname) === false) {
      throw new Error('Redirect host not authorized');
    }
    ctx.progress?.(scrub('Fetching ' + url.hostname));
    const response = await fetch(url, {
      redirect: 'manual', credentials: 'omit', signal,
      headers: { 'user-agent': 'flakeledger (+https://github.com/loktrishal-05/flakeledger)' },
    });
    const location = response.headers.get('location');
    if (!location || ![301, 302, 303, 307, 308].includes(response.status)) return { response, url };
    await response.body?.cancel();
    url = parse(location, url);
  }
  throw new Error('Too many redirects (maximum 5)');
}

async function readBody(response: Response) {
  const reader = response.body?.getReader();
  const parts: Uint8Array[] = [];
  let bytes = 0;
  while (reader && bytes < limit) {
    const chunk = await reader.read();
    if (chunk.done) break;
    const part = chunk.value.subarray(0, limit - bytes);
    parts.push(part);
    bytes += part.length;
  }
  if (bytes === limit) await reader?.cancel();
  return { body: Buffer.concat(parts).toString(), bytes, truncated: bytes === limit };
}

async function run({ url: raw, format = 'markdown', timeoutMs = 30000 }: Input, ctx: ToolContext, resolve: Lookup) {
  const signal = AbortSignal.any([ctx.signal, AbortSignal.timeout(Math.min(timeoutMs, 120000))]);
  const { response, url } = await request(parse(raw), ctx, signal, resolve);
  const type = response.headers.get('content-type') ?? 'application/octet-stream';
  const mime = type.split(';')[0]!.trim().toLowerCase();
  const binary = !mime.startsWith('text/') && !(mime.startsWith('application/')
    && /(?:json|xml|javascript)$/.test(mime));
  const data = binary ? { bytes: response.headers.get('content-length') ?? 'unknown', body: '', truncated: false }
    : await readBody(response);
  if (binary) await response.body?.cancel();
  const header = `Fetched ${url.href} (${response.status}, ${type}, ${data.bytes} bytes)`;
  const content = format !== 'html' && ['text/html', 'application/xhtml+xml'].includes(mime)
    ? convertHtml(data.body, url.href, format === 'markdown') : data.body;
  const output = header + (binary ? '' : '\n' + content) + (data.truncated ? '\n[body truncated]' : '');
  const capped = capOutput(scrub(output, environmentSecrets(ctx.env)), { maxBytes: 102400 - 64, maxLines: Infinity });
  return { ok: response.ok, output: capped.text, truncated: capped.truncated || data.truncated };
}

export function createWebfetch(resolve: Lookup = lookup): Tool<Input> {
  return {
    name: 'webfetch', kind: 'fetch',
    description: 'Fetch only URLs provided by the user or documentation needed for the task. Defaults to Markdown.',
    ...inputs<Input>({ url: text, format: { type: 'string', enum: ['markdown', 'text', 'html'] },
      timeoutMs: { ...positive(30000), maximum: 120000 } }, ['url']),
    target: input => URL.parse(input.url)?.hostname ?? '',
    title: input => 'Fetch ' + (URL.parse(input.url)?.hostname ?? 'invalid URL'),
    execute: (input, ctx) => run(input, ctx, resolve),
  };
}

export const webfetch = createWebfetch();

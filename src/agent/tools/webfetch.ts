import { request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { redact } from '../../security/redact.ts';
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
// BlockList matches mapped IPv6 subnets against native IPv4 too. Keep families separate.
const blockedV4 = new BlockList();
for (const [octets, prefix] of [
  [[0, 0, 0, 0], 8], // This network
  [[127, 0, 0, 0], 8], // Loopback
  [[10, 0, 0, 0], 8], // Private class A
  [[172, 16, 0, 0], 12], // Private class B
  [[192, 168, 0, 0], 16], // Private class C
  [[224, 0, 0, 0], 3], // Multicast and reserved
  [[169, 254, 0, 0], 16], // Link-local
  [[100, 64, 0, 0], 10], // Carrier-grade NAT
  [[168, 63, 129, 16], 32], // Azure platform
] as const) blockedV4.addSubnet(octets.join('.'), prefix);

function networkV6(first: number, sixth = 0) {
  return [first, 0, 0, 0, 0, sixth, 0, 0].map(word => word.toString(16)).join(':');
}

const globalV6 = new BlockList();
globalV6.addSubnet(networkV6(0x2000), 3, 'ipv6'); // Global unicast
const blockedV6 = new BlockList();
for (const [network, prefix] of [
  [networkV6(0), 96], // IPv4-compatible
  [networkV6(0xff00), 8], // Multicast
  [networkV6(0xfec0), 10], // Site-local
  [networkV6(0x2002), 16], // 6to4
  [networkV6(0x2001), 32], // Teredo
  [networkV6(0, 0xffff), 96], // IPv4-mapped
  [networkV6(0xfc00), 7], // Unique local
  [networkV6(0xfe80), 10], // Link-local
] as const) blockedV6.addSubnet(network, prefix, 'ipv6');

function parse(value: string, base?: URL) {
  const url = new URL(value, base);
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Only HTTP and HTTPS are supported');
  if (url.username || url.password) throw new Error('URL credentials are forbidden');
  return url;
}

export function privateAddress(address: string) {
  const family = isIP(address);
  if (family === 4) return blockedV4.check(address);
  return family !== 6 || !globalV6.check(address, 'ipv6') || blockedV6.check(address, 'ipv6');
}

async function checkHost(url: URL, resolve: Lookup, signal: AbortSignal, allowPrivate: boolean) {
  signal.throwIfAborted();
  const hostname = url.hostname.replace(/^\[|\]$/g, '');
  const host = hostname.replace(/\.$/, '');
  if (!allowPrivate && (['localhost', 'metadata.google.internal'].includes(host) || host.endsWith('.localhost'))) {
    throw new Error('Private host refused');
  }
  const stopped = Promise.withResolvers<never>();
  const abort = () => stopped.reject(signal.reason);
  signal.addEventListener('abort', abort, { once: true });
  try {
    const records = isIP(host) ? [{ address: host }] : await Promise.race([resolve(hostname, { all: true }), stopped.promise]);
    if (!records.length || records.some(record => !isIP(record.address) || !allowPrivate && privateAddress(record.address))) throw new Error('Private address refused');
    return records[0]!.address;
  } finally {
    signal.removeEventListener('abort', abort);
  }
}

function checkUrl(url: URL, ctx: ToolContext) {
  const options = { secrets: [...environmentSecrets(ctx.env), ...environmentSecrets(), ...(ctx.sensitiveValues ?? [])] };
  const values = [url.pathname, ...url.searchParams.keys(), ...url.searchParams.values(), ...url.searchParams.entries()].flatMap(value =>
    typeof value === 'string' ? [value] : [value.join('=')]);
  for (const value of values) {
    let decoded = value;
    for (let i = 0; i < 5; i++) {
      if (redact(decoded, options) !== decoded) throw new Error('Sensitive URL refused');
      const next = decodeURIComponent(decoded);
      if (next === decoded) break;
      decoded = next;
    }
  }
}

function pinnedRequest(url: URL, address: string, signal: AbortSignal): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    const send = url.protocol === 'https:' ? httpsRequest : httpRequest;
    const request = send(url, {
      signal, agent: false, family: isIP(address),
      lookup: (_host, _options, callback) => callback(null, address, isIP(address)),
      headers: { 'user-agent': 'flakeledger (+https://github.com/loktrishal-05/flakeledger)' },
    }, response => {
      response.on('error', reject);
      resolve(response);
    });
    request.on('error', error => reject(signal.aborted ? signal.reason : error));
    request.end();
  });
}

async function request(start: URL, ctx: ToolContext, signal: AbortSignal, resolve: Lookup) {
  let url = start;
  for (let redirects = 0; redirects <= 5; redirects++) {
    signal.throwIfAborted();
    checkUrl(url, ctx);
    if (url.origin !== start.origin && ctx.allowRedirect?.(url.hostname) === false) {
      throw new Error('Redirect host not authorized');
    }
    ctx.progress?.(scrub('Fetching ' + url.hostname));
    const address = await checkHost(url, resolve, signal, ctx.webfetch?.allowPrivate === true);
    const response = await pinnedRequest(url, address, signal);
    const location = response.headers.location;
    if (!location || ![301, 302, 303, 307, 308].includes(response.statusCode!)) return { response, url };
    response.destroy();
    url = parse(location, url);
  }
  throw new Error('Too many redirects (maximum 5)');
}

async function readBody(response: IncomingMessage) {
  if ([204, 205, 304].includes(response.statusCode!)) {
    response.destroy();
    return { body: '', bytes: 0, truncated: false };
  }
  const parts: Uint8Array[] = [];
  let bytes = 0;
  // Leaving the iterator destroys the stream, including on truncation.
  for await (const chunk of response) {
    const part: Buffer = chunk.subarray(0, limit - bytes);
    parts.push(part);
    bytes += part.length;
    if (bytes === limit) break;
  }
  return { body: Buffer.concat(parts).toString(), bytes, truncated: bytes === limit };
}

async function run({ url: raw, format = 'markdown', timeoutMs = 30000 }: Input, ctx: ToolContext, resolve: Lookup) {
  const signal = AbortSignal.any([ctx.signal, AbortSignal.timeout(Math.min(timeoutMs, 120000))]);
  const { response, url } = await request(parse(raw), ctx, signal, resolve);
  const status = response.statusCode!;
  if (status < 200 || status > 599) {
    response.destroy();
    throw new RangeError(`Invalid HTTP status ${status}`);
  }
  const type = response.headers['content-type'] ?? 'application/octet-stream';
  const mime = type.split(';')[0]!.trim().toLowerCase();
  const binary = !mime.startsWith('text/') && !(mime.startsWith('application/')
    && /(?:json|xml|javascript)$/.test(mime));
  const data = binary ? { bytes: response.headers['content-length'] ?? 'unknown', body: '', truncated: false }
    : await readBody(response);
  if (binary) response.destroy();
  const header = `Fetched ${url.href} (${status}, ${type}, ${data.bytes} bytes)`;
  const content = format !== 'html' && ['text/html', 'application/xhtml+xml'].includes(mime)
    ? convertHtml(data.body, url.href, format === 'markdown') : data.body;
  const output = header + (binary ? '' : '\n' + content) + (data.truncated ? '\n[body truncated]' : '');
  const capped = capOutput(scrub(output, environmentSecrets(ctx.env)), { maxBytes: 102400 - 64, maxLines: Infinity });
  return { ok: status < 300, output: capped.text, truncated: capped.truncated || data.truncated };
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

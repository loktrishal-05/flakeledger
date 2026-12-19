import { createHash } from 'node:crypto';
import type { ChildProcess } from 'node:child_process';
import { addAbortListener } from 'node:events';
import { statSync } from 'node:fs';
import { McpHttpClient, McpStdioClient, type JsonObject, type McpTool } from '@future-agi/omega-core';
import { isRecord, type FlakeConfig } from '../config/schema.ts';
import { isTrusted, recordTrust, trustPath, workspaceIdentity } from '../config/trust.ts';
import { resolveExecutable } from '../exec-path.ts';
import { killTree } from '../kill-tree.ts';
import { canonicalJson, environmentSecrets, scrub } from '../ledger.ts';
import { safePath } from '../safe-path.ts';
import { safeChildEnv } from '../security/env.ts';
import type { JsonSchema, Tool } from './tools/types.ts';

type Client = McpStdioClient | McpHttpClient;
type Options = { config?: FlakeConfig['mcp']; cwd: string; env: NodeJS.ProcessEnv; reserved?: string[] };
export type McpStatus = {
  name: string; type: 'local' | 'remote'; status: 'connected' | 'failed' | 'disabled'; tools: number; error?: string;
};

function expand(values: Record<string, string> | undefined, env: NodeJS.ProcessEnv, secrets: string[], allowed: string[] = []) {
  return Object.fromEntries(Object.entries(values ?? {}).map(([key, value]) => {
    const count = secrets.length;
    const expanded = value.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}|\{env:([A-Za-z_][A-Za-z0-9_]*)\}/g, (_, modern: string, legacy: string) => {
      const name = modern ?? legacy;
      if (!allowed.includes(name)) throw new Error('MCP environment variable is not approved');
      const secret = Object.hasOwn(env, name) ? env[name] : undefined;
      if (secret === undefined) throw new Error('Missing environment variable for MCP server');
      secrets.push(secret);
      return secret;
    });
    if (count !== secrets.length) secrets.push(expanded);
    return [key, expanded];
  }));
}

function displayContent(value: unknown) {
  if (!isRecord(value)) return '[content]';
  if (value.type === 'text' && typeof value.text === 'string') return value.text;
  if (value.type === 'resource' && isRecord(value.resource)) return `[resource ${value.resource.uri}]`;
  if (value.type === 'resource_link') return `[resource ${value.uri}]`;
  if (value.type === 'image') return '[image]';
  if (value.type === 'audio') return '[audio]';
  return '[content]';
}

function stdioChild(client: Client) {
  // Omega 1.4.2 keeps the stdio process handle private. Its close() only kills the direct child.
  return client instanceof McpStdioClient ? Reflect.get(client, 'child') as ChildProcess | undefined : undefined;
}

function catalogOf(tools: McpTool[]) {
  return tools.map(({ name, description, title, inputSchema }) => ({ name, description, title, inputSchema }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

function hash(value: object) {
  return createHash('sha256').update(canonicalJson(value)).digest('hex');
}

function toTool(name: string, server: string, raw: McpTool, client: Client, redact: (text: string) => string,
  shutdown: AbortSignal, integrity: NonNullable<Tool['integrity']>, digest: string, child?: ChildProcess): Tool<JsonObject> {
  return {
    name, kind: 'mcp', integrity, readOnlyHint: raw.annotations?.readOnlyHint === true,
    description: `[mcp:${server}] ${redact(raw.description ?? raw.title ?? raw.name)}`,
    parameters: (raw.inputSchema as JsonSchema | undefined) ?? { type: 'object', properties: {} },
    validate: input => isRecord(input) ? { ok: true, value: input as JsonObject } : { ok: false, error: 'Expected object' },
    target: () => name,
    title: () => name,
    async execute(input, context) {
      const signal = AbortSignal.any([shutdown, context.signal]);
      try {
        signal.throwIfAborted();
        if (!integrity.approved()) return { ok: false, output: 'MCP integrity approval required' };
        if (child && stdioChild(client) !== child) return { ok: false, output: 'MCP stdio server stopped' };
        if (hash(catalogOf(await client.listTools())) !== digest) {
          return { ok: false, output: 'MCP tool catalog changed; reconnect for approval' };
        }
        signal.throwIfAborted();
        const result = await client.callTool(raw.name, input, { signal });
        const bytes = Buffer.from(redact((result.content ?? []).map(displayContent).join('\n')));
        const truncated = bytes.length > 50_000;
        return {
          ok: !result.isError, truncated,
          output: new TextDecoder().decode(bytes.subarray(0, 50_000), { stream: truncated }),
        };
      } catch {
        return { ok: false, output: signal.aborted ? 'MCP tool call cancelled' : 'MCP tool call failed' };
      }
    },
  };
}

async function close(client: Client, child?: ChildProcess) {
  try {
    for (const process of new Set([stdioChild(client), child])) {
      if (process?.exitCode === null && process.signalCode === null) killTree(process, 2000, true);
    }
  } finally {
    await client.close();
  }
}

export class McpManager {
  readonly #options: Options;
  readonly #stop = new AbortController();
  readonly #clients = new Map<Client, ChildProcess | undefined>();
  readonly #statuses = new Map<string, McpStatus>();
  readonly #tools = new Map<string, Tool[]>();
  readonly #used: Set<string>;
  #connecting?: Promise<void>;
  #closing?: Promise<void>;

  constructor(options: Options) {
    this.#options = options;
    this.#used = new Set(options.reserved);
  }

  connectAll(signal: AbortSignal, ready?: (tools: Tool[]) => void) {
    const combined = AbortSignal.any([signal, this.#stop.signal]);
    return this.#connecting ??= Promise.all(Object.entries(this.#options.config ?? {}).map(async ([name, server]) => {
      const status: McpStatus = { name, type: server.type, status: 'disabled', tools: 0 };
      if (server.enabled !== false) {
        const entries = await this.#connect(server, status, combined);
        this.#statuses.set(name, status);
        ready?.(entries);
      } else this.#statuses.set(name, status);
    })).then(() => undefined);
  }

  async #connect(server: NonNullable<Options['config']>[string], status: McpStatus, signal: AbortSignal) {
    const { cwd, env } = this.#options;
    const secrets: string[] = [];
    const timeoutMs = server.timeoutMs ?? 15_000;
    const timeout = AbortSignal.timeout(timeoutMs);
    const requestTimeoutMs = Math.max(30_000, timeoutMs);
    const attempt = AbortSignal.any([signal, timeout]);
    const cancelled = Promise.withResolvers<never>();
    const subscription = addAbortListener(attempt, () => cancelled.reject(attempt.reason));
    let client: Client | undefined;
    let child: ChildProcess | undefined;
    let connecting = true;
    try {
      if (attempt.aborted) {
        await cancelled.promise;
      }
      if (server.type === 'local') {
        const directory = server.cwd === undefined ? cwd : safePath(cwd, server.cwd);
        if (!statSync(directory).isDirectory()) throw new Error('Invalid MCP working directory');
        const [command, ...args] = server.command;
        client = new McpStdioClient({
          command: resolveExecutable(command!), args, cwd: directory, env: { ...safeChildEnv(env), ...expand(server.env, env, secrets, server.envAllow) }, requestTimeoutMs,
          stderr() { /* Discard untrusted diagnostics, including split secrets. */ },
        });
      } else {
        const headers = expand(server.headers, env, secrets, server.envAllow);
        client = new McpHttpClient({
          url: server.url, headers, redact: secrets, requestTimeoutMs,
          fetch: (resource, init) => fetch(resource, {
            ...init, redirect: 'error',
            signal: connecting ? AbortSignal.any([attempt, ...(init?.signal ? [init.signal] : [])]) : init?.signal,
          }),
        });
      }
      const pending = client.listTools();
      child = stdioChild(client);
      this.#clients.set(client, child);
      const raw = await Promise.race([pending, cancelled.promise]);
      attempt.throwIfAborted();
      const redactions = [...secrets, ...environmentSecrets(env)];
      const redact = (value: string) => scrub(value, redactions);
      const quotedSecrets = secrets.filter(Boolean).map(secret => JSON.stringify(secret).slice(1, -1));
      const identity = workspaceIdentity(cwd);
      const catalog = catalogOf(raw);
      const pin = { ...identity, workspace: hash([identity.workspace, status.name, server]), digest: hash(catalog) };
      const path = trustPath(identity, env, process.platform, undefined, 'mcp-approvals.jsonl');
      const integrity = {
        approved: () => isTrusted(pin, path),
        remember: () => recordTrust(pin, path, 'add'),
        description: redact(canonicalJson(catalog)),
      };
      const entries = raw.filter(tool => {
        const schema = JSON.stringify(tool.inputSchema);
        return schema === undefined || !quotedSecrets.some(secret => schema.includes(secret));
      }).map(tool =>
        toTool(this.#name(status.name, redact(tool.name)), status.name, tool, client!, redact, this.#stop.signal, integrity, pin.digest, child));
      this.#tools.set(status.name, entries);
      Object.assign(status, { status: 'connected', tools: entries.length });
      return entries;
    } catch {
      if (client && this.#clients.delete(client)) await close(client, child).catch(() => undefined);
      status.status = 'failed';
      status.error = timeout.aborted ? 'Connection timed out' : signal.aborted ? 'Connection cancelled' : 'Connection failed';
      return [];
    } finally {
      connecting = false;
      subscription[Symbol.dispose]();
    }
  }

  #name(server: string, tool: string) {
    const base = `${server}_${tool}`.replace(/[^a-zA-Z0-9_-]/g, '_');
    let name = base.slice(0, 64);
    for (let index = 2; this.#used.has(name); index++) {
      const suffix = `_${index}`;
      name = base.slice(0, 64 - suffix.length) + suffix;
    }
    this.#used.add(name);
    return name;
  }

  status() {
    return [...this.#statuses.values()].sort((a, b) => a.name.localeCompare(b.name)).map(status => ({ ...status }));
  }

  tools(server?: string) { return server === undefined ? [...this.#tools.values()].flat() : [...(this.#tools.get(server) ?? [])]; }

  closeAll() {
    this.#stop.abort();
    return this.#closing ??= Promise.resolve(this.#connecting).finally(async () => {
      await Promise.allSettled([...this.#clients].map(([client, child]) => close(client, child)));
      this.#clients.clear();
      this.#tools.clear();
    });
  }
}

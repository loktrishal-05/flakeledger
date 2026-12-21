import { lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { cleanupTemp } from './arena-cleanup.ts';
import { tmpdir } from 'node:os';
import { basename, dirname, resolve } from 'node:path';
import { nodeScript, resolveExecutable } from '../src/exec-path.ts';
import { git, metadata } from '../src/fixer.ts';
import { scrub } from '../src/ledger.ts';
import { runAgent } from '../src/omega/tirion.ts';

// Windows temp paths can use 8.3 aliases that agent sandboxes treat as a different workspace.
export function canonicalDir(path: string) {
  return realpathSync.native(path);
}

async function inspectEdit(tree: string, initial: string, info: Record<string, unknown>) {
  const numstat = await git(tree, 'diff', '--numstat', '--ignore-cr-at-eol', initial, '--');
  info.numstat = scrub(numstat);
  info.untracked = (await git(tree, 'ls-files', '--others', '-z')).split('\0').filter(Boolean).map(name => scrub(name));
  const path = resolve(tree, 'note.txt');
  if (!lstatSync(path, { throwIfNoEntry: false })?.isFile()) return;
  const note = readFileSync(path, 'utf8');
  info.note = scrub(note).slice(0, 120);
  info.edited = numstat.trim() === '1\t0\tnote.txt' && /^a\r?\nb(?:\r?\n)?$/.test(note);
}

export async function preflight(selected: Agent[], out: string, configure = prepare, repoDir = process.cwd()) {
  mkdirSync(out, { recursive: true });
  const artifact = resolve(out, 'preflight.json');
  // Invalidate any older success even if this probe is interrupted.
  writeFileSync(artifact, '[]\n');
  const baseCommit = (await git(repoDir, 'rev-parse', 'HEAD')).trim();
  const results: Record<string, unknown>[] = [];
  for (const agent of selected) {
    const root = mkdtempSync(resolve(tmpdir(), 'arena-'));
    const file = resolve(root, 'prompt.txt');
    let tree = resolve(root, 'repo');
    const prompt = 'Append a second line to note.txt containing exactly: b. Do not edit any other file.';
    const info: Record<string, unknown> = { agent, baseCommit, ...configuration(agent), edited: false, version: null,
      numstat: '', untracked: [], note: '', finalText: '' };
    let initial = '';
    try {
      mkdirSync(tree);
      tree = canonicalDir(tree);
      await git(tree, 'init', '-q');
      const note = resolve(tree, 'note.txt');
      writeFileSync(note, 'a\n');
      await git(tree, 'add', 'note.txt');
      await git(tree, '-c', 'user.name=arena', '-c', 'user.email=arena@localhost', 'commit', '-qm', 'Initial note');
      initial = (await git(tree, 'rev-parse', 'HEAD')).trim();
      const worker = await configure(agent, tree, agent, undefined, path => {
        info.path = text(basename(path));
      });
      info.version = text(worker.version);
      writeFileSync(file, prompt);
      const start = performance.now();
      const r = await worker.invoke(prompt, file, tree, 120);
      Object.assign(info, { exit: r.exitCode, claim: r.outcome, effectiveModel: r.effectiveModel || null,
        finalText: scrub(r.finalText).slice(-300),
        inputTokens: r.inputTokens, outputTokens: r.outputTokens, wallMs: Math.round(performance.now() - start) });
      if (r.exitCode || r.outcome !== 'completed') info.failure = r.timedOut ? 'timeout' : text(r.diagnostic).trim() || `exit ${r.exitCode}, ${r.outcome}`;
    } catch (error) { info.failure = text(String(error)); }
    try { if (initial) await inspectEdit(tree, initial, info); }
    catch (error) { info.failure ??= text(String(error)); }
    finally { cleanupTemp(root); }
    results.push(info);
    console.log(JSON.stringify(info));
  }
  writeFileSync(artifact, JSON.stringify(results, null, 2) + '\n');
  const failed = results.filter(row => !passed(row));
  if (failed.length) throw new Error(`Preflight failed: ${failed.map(row => row.agent).join(', ')}`);
}

function passed(row: Record<string, unknown>) {
  return row.edited === true && row.exit === 0 && row.claim === 'completed' && !row.failure &&
    typeof row.version === 'string' && row.version.trim().length > 0;
}

export function requirePreflight(out: string, selected: Agent[], baseCommit: string) {
  try {
    const raw = readFileSync(resolve(out, 'preflight.json'), 'utf8');
    const rows = JSON.parse(raw);
    if (Array.isArray(rows) && rows.length === selected.length &&
        selected.every(agent => rows.some(row => row?.agent === agent && passed(row) && row.baseCommit === baseCommit &&
          row.model === configuration(agent).model && JSON.stringify(row.argv) === JSON.stringify(configuration(agent).argv)))) return raw;
  } catch { /* Missing or malformed evidence cannot authorize a run. */ }
  throw new Error('Run --preflight --out <dir> first');
}

export const agents = ['tirion', 'codex', 'opencode', 'claude'] as const;
export type Agent = typeof agents[number];
const model = 'opencode/deepseek-v4.1-flash-free';
const codexModel = process.env.ARENA_CODEX_MODEL || 'gpt-6.2-sol';
const tools = 'Read,Glob,Grep,Edit,Write';
function configuration(agent: Agent, tree = '<tree>', timeout = '<seconds>') {
  switch (agent) {
    case 'tirion': return { model: null, argv: ['--prompt', '-', '--format', 'result-json', '--access', 'workspace',
      '--mode', 'build', '--prompt-permission-mode', 'auto-approve-ask', '--no-subagents', '--timeout', timeout, '-C', tree] };
    case 'codex': return { model: codexModel, argv: ['-a', 'never', 'exec', '--ignore-user-config', '-c', 'features.prefer_mxc=true',
      '--sandbox', 'workspace-write', '--ephemeral', '--json', '-C', tree, '--model', codexModel, '-'] };
    case 'opencode': return { model, argv: ['run', '--agent', 'build', '--model', model, '--format', 'json', '--auto'] };
    case 'claude': return { model: null, argv: ['-p', '--output-format', 'json', '--permission-mode', 'dontAsk', '--tools', tools,
      '--allowedTools', tools, '--strict-mcp-config', '--no-session-persistence'] };
  }
}

const amount = (n: unknown) => typeof n === 'number' && Number.isFinite(n) && n >= 0 ? n : null;
const message = (s: unknown) => typeof s === 'string' ? scrub(s) : '';
const text = (s: unknown) => message(s).slice(0, 1024);

type Event = {
  final_text?: unknown; type?: string; subtype?: string; is_error?: boolean; result?: unknown; model?: unknown; session_id?: unknown;
  modelUsage?: object; total_cost_usd?: unknown; thread_id?: unknown; item?: { type?: string; text?: unknown };
  usage?: { input_tokens?: unknown; output_tokens?: unknown; turn?: Event['usage']; session?: Event['usage']; estimated_usd_micros?: unknown; subscription_covered?: unknown };
  estimated_usd_micros?: unknown; subscription_covered?: unknown;
  sessionID?: unknown; part?: Event; id?: string; text?: unknown; reason?: string; cost?: unknown;
  tokens?: { input?: unknown; output?: unknown };
};

// Consume JSONL before the sandbox truncates its stdout tail. Never retain tool payloads.
export function parser(agent: Agent) {
  let pending = '', failed = false, outcome = 'error', finalText = '', sessionId = '', diagnostic = '';
  let effectiveModel = agent === 'opencode' ? model : agent === 'codex' ? codexModel : '';
  let inputTokens: number | null = null, outputTokens: number | null = null, costUsd: number | null = null;
  let subscription_covered: boolean | null = null;
  const steps = new Set<string>();
  function add(input: unknown, output: unknown) {
    if (amount(input) !== null) inputTokens = (inputTokens ?? 0) + Number(input);
    if (amount(output) !== null) outputTokens = (outputTokens ?? 0) + Number(output);
  }
  function event(line: string) {
    let parsed;
    try { parsed = JSON.parse(line); } catch { return; }
    const e = parsed;
    if (!e || typeof e !== 'object') return;
    if (e.type === 'error' || e.type === 'turn.failed') {
      failed = true;
      diagnostic = text(e.error?.data?.message ?? e.error?.message ?? e.message ?? e.error);
    }
    handlers[agent](e, line);
  }
  const handlers = { tirion: tirionResult, claude: claudeResult, codex: codexEvent, opencode: opencodeEvent };
  function tirionResult(e: Event, line: string) {
      const info = metadata(line);
      if (!info) return;
      ({ outcome, sessionId } = info);
      finalText = message(e.final_text);
      effectiveModel = info.effectiveModel ?? '';
      const { turn, session } = e.usage ?? {};
      inputTokens = amount(turn?.input_tokens ?? session?.input_tokens);
      outputTokens = amount(turn?.output_tokens ?? session?.output_tokens);
      const micros = amount(turn?.estimated_usd_micros ?? session?.estimated_usd_micros ?? e.usage?.estimated_usd_micros ?? e.estimated_usd_micros);
      costUsd = micros === null ? null : micros / 1e6;
      const covered = turn?.subscription_covered ?? session?.subscription_covered ?? e.usage?.subscription_covered ?? e.subscription_covered;
      subscription_covered = typeof covered === 'boolean' ? covered : null;
  }
  function claudeResult(e: Event) {
      if (e.type !== 'result') return;
      outcome = e.is_error === false && e.subtype === 'success' ? 'completed' : 'error';
      finalText = message(e.result);
      if (outcome === 'error') diagnostic = text(e.subtype) || 'Claude result error';
      sessionId = text(e.session_id);
      effectiveModel = text(e.model ?? Object.keys(e.modelUsage ?? {})[0]);
      add(e.usage?.input_tokens, e.usage?.output_tokens);
      costUsd = amount(e.total_cost_usd);
  }
  function codexEvent(e: Event) {
      if (e.type === 'thread.started') sessionId = text(e.thread_id);
      if (e.model) effectiveModel = text(e.model);
      if (e.type === 'item.completed' && e.item?.type === 'agent_message') finalText = message(e.item.text);
      if (e.type === 'turn.completed') {
        outcome = 'completed';
        add(e.usage?.input_tokens, e.usage?.output_tokens);
      }
  }
  function opencodeEvent(e: Event) {
      const p = e.part ?? e;
      if (e.sessionID) sessionId = text(e.sessionID);
      if (e.type === 'text') finalText = message(p.text);
      if (e.type !== 'step_finish' || (p.id && steps.has(p.id))) return;
      if (p.id) steps.add(p.id);
      add(p.tokens?.input, p.tokens?.output);
      const cost = amount(p.cost);
      if (cost !== null) costUsd = (costUsd ?? 0) + cost;
      outcome = !p.reason || p.reason === 'stop' ? 'completed' : 'incomplete';
  }
  function feed(chunk: string) {
    if (agent === 'claude' || !chunk.includes('\n')) { pending += chunk; return; }
    const lines = (pending + chunk).split('\n');
    pending = lines.pop()!;
    for (const line of lines) event(line);
  }
  return { feed, finish(stdout = '') {
    if (agent === 'claude') event(pending + stdout);
    else feed(stdout + '\n');
    return { outcome: failed ? 'error' : outcome, finalText, sessionId, effectiveModel, diagnostic,
      inputTokens, outputTokens, costUsd, subscription_covered };
  } };
}

// Read npm's generated target, never execute a shell or assume a package layout.
export function entryPoint(executable: string) {
  const script = nodeScript(executable);
  if (script) {
    // Node reads the script; POSIX execute permission is needed only for Node itself.
    if (!statSync(script).isFile()) throw new Error('Invalid Node entry point');
    return resolve(script);
  }
  const shim = resolveExecutable(executable);
  if (!/\.(cmd|bat|ps1)$/i.test(shim)) return shim;
  const source = readFileSync(shim, 'utf8');
  const match = /"(?:%dp0%|%~dp0|\$basedir)[\\/]+((?:node_modules|\.\.)[\\/][^"\r\n]+)"/i.exec(source);
  if (!match) throw new Error('Unsupported npm shim');
  return resolveExecutable(resolve(dirname(shim), match[1]!.replaceAll('\\', '/')));
}

export async function prepare(agent: Agent, cwd: string, executable: string = agent, savedVersion?: string,
  observe?: (path: string, version?: string) => void) {
  const path = entryPoint(executable);
  observe?.(path);
  const js = nodeScript(executable) || /\.[cm]?js$/i.test(path) || (process.platform === 'win32' && !/\.exe$/i.test(path));
  const command = js ? process.execPath : path;
  const run = (args: string[], tree = cwd, timeoutMs = 30000, onOutput?: (chunk: string) => void, stdin?: string, onSpawn?: () => void) =>
    runAgent({ id: agent, name: agent, command, args: js ? [path, ...args] : args, onOutput, stdin, onSpawn, captureStderr: true, terminateDescendants: Boolean(onOutput) }, tree, timeoutMs);
  const probe = async (...args: string[]) => {
    const result = await run(args);
    if (result.exitCode || !result.stdout.trim()) {
      const reason = result.timedOut ? 'timeout' : text(result.stderr).trim() || `exit ${result.exitCode}, no usable output`;
      throw new Error(`Unavailable ${agent} ${args.join(' ')}: ${reason}`);
    }
    return result.stdout.trim();
  };
  const version = savedVersion ?? text((await probe('--version')).split('\n')[0]);
  observe?.(path, version);
  if (!savedVersion && agent === 'opencode' && (!/--auto\b/.test(await probe('run', '--help')) ||
      !(await probe('models')).split(/\r?\n/).includes(model))) throw new Error(`Unavailable ${model} or --auto`);
  return { version, async invoke(prompt: string, _file: string, tree: string, timeoutSec: number, onSpawn?: () => void) {
    const output = parser(agent);
    const { argv } = configuration(agent, tree, String(timeoutSec));
    const result = await run(argv, tree, timeoutSec * 1000, output.feed, prompt, onSpawn);
    if (!result.spawned) throw new Error(result.stderr || `Could not spawn ${agent}`);
    const parsed = output.finish();
    return { ...parsed, diagnostic: parsed.diagnostic || result.stderr, exitCode: result.exitCode, subagentSessionId: result.id, workerMs: result.durationMs,
      processStatus: result.status, timedOut: result.timedOut, cancelled: result.cancelled };
  } };
}

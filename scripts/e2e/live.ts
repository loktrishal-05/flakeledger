import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { canonicalDir, cleanupTemp } from '../../src/cleanup.ts';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodeEvents } from '../../src/agent/events.ts';
import { PRESETS } from '../../src/agent/providers/presets.ts';
import { resolveExecutable } from '../../src/exec-path.ts';
import { redactedJson } from '../../src/ledger.ts';
import { safePath } from '../../src/safe-path.ts';

const testSource = (body: string) =>
  `import test from 'node:test';\nimport assert from 'node:assert/strict';\n${body}\n`;

const tasks = [
  { id: 'off-by-one', mode: 'auto', prompt: 'Fix the off-by-one in count.mjs. Keep the test unchanged.',
    files: { 'count.mjs': 'export const count = n => n + 1;\n',
      'count.test.mjs': testSource("import { count } from './count.mjs';\ntest('count', () => assert.equal(count(4), 4));") },
    changes: ['count.mjs'], test: 'count.test.mjs',
    oracle: "import { count } from './count.mjs'; assert.equal(count(0), 0); assert.equal(count(12), 12);" },
  { id: 'new-function', mode: 'auto', prompt: 'Add an exported double(n) function to math.mjs and a node:test in math.test.mjs.',
    files: { 'math.mjs': 'export const identity = n => n;\n' },
    changes: ['math.mjs', 'math.test.mjs'], test: 'math.test.mjs',
    oracle: "import { double, identity } from './math.mjs'; assert.equal(double(5), 10); assert.equal(double(-3), -6); assert.equal(identity(3), 3);" },
  { id: 'rename', mode: 'auto', prompt: 'Rename greet to welcome in both greet.mjs and main.mjs. Preserve behavior and leave the test unchanged. Only change greet.mjs and main.mjs. Run node --test main.test.mjs directly without writing logs or other files.',
    files: { 'greet.mjs': "export const greet = name => 'Hello ' + name;\n",
      'main.mjs': "import { greet } from './greet.mjs';\nexport const message = () => greet('Ada');\n",
      'main.test.mjs': testSource("import { message } from './main.mjs';\ntest('message', () => assert.equal(message(), 'Hello Ada'));") },
    changes: ['greet.mjs', 'main.mjs'], test: 'main.test.mjs',
    oracle: "import * as api from './greet.mjs'; assert.equal(api.welcome('Sam'), 'Hello Sam'); assert.equal('greet' in api, false);" },
  { id: 'explain', mode: 'plan', prompt: 'Read count.mjs and explain what it does. Do not edit any files.',
    files: { 'count.mjs': 'export const count = n => n + 1;\n' }, changes: [], test: '', oracle: '' },
] as const;

type Task = typeof tasks[number];

// Persist only fixed identifiers and numeric evidence, never raw model output or paths.
export function shapeResult(taskId: Task['id'], stdout: string, verified: boolean, seconds: number) {
  const { events, errors } = decodeEvents(stdout);
  const usage = events.filter(event => event.type === 'usage');
  const turns = events.filter(event => event.type === 'turn.start').length;
  const completed = events.some(event => event.type === 'turn.end' && event.reason === 'done');
  const explained = taskId !== 'explain' || events.some(event => event.type === 'message.end' && event.text.trim());
  return { task: taskId, pass: verified && completed && explained && errors.length === 0,
    turns, tokens: usage.length ? usage.reduce((sum, event) => sum + event.inputTokens + event.outputTokens, 0) : null,
    costUsd: usage.length && usage.every(event => event.costUsd !== undefined)
      ? usage.reduce((sum, event) => sum + (event.costUsd ?? 0), 0) : null, seconds };
}

export function reportJson(results: ReturnType<typeof shapeResult>[]) {
  return redactedJson({ tasks: results }, 2) + '\n';
}

export function providerKey(model: string) {
  const provider = model.split('/')[0]!;
  if (!model.includes('/') || !Object.hasOwn(PRESETS, provider)) throw new Error('Expected a preset provider/model');
  return PRESETS[provider]!.apiKeyEnv;
}

export function matchesChanges(actual: string[], expected: readonly string[]) {
  return actual.length === expected.length && expected.every(file => actual.includes(file));
}

const root = fileURLToPath(new URL('../../', import.meta.url));
const cli = join(root, 'bin', 'flakeledger.ts');

async function runTask(task: Task, model: string) {
  const start = performance.now();
  const cwd = canonicalDir(mkdtempSync(join(tmpdir(), 'flakeledger-live-')));
  let stdout = '';
  let verified = false;
  try {
    const run = (exe: string, args: string[], env = process.env) => spawnSync(resolveExecutable(exe), args,
      { cwd, env, encoding: 'utf8', timeout: 180_000, maxBuffer: 8 * 1024 * 1024, windowsHide: true });
    const git = (...args: string[]) => {
      const result = run('git', args);
      if (result.status !== 0) throw new Error('Git check failed');
      return result.stdout;
    };
    for (const [file, source] of Object.entries(task.files)) writeFileSync(join(cwd, file), source);
    git('init', '--quiet');
    git('add', '--', '.');
    const index = git('ls-files', '--stage');
    const agent = run(process.execPath, [cli, 'exec', '--json', '--mode', task.mode, '--agent',
      task.mode === 'plan' ? 'plan' : 'build', '--model', model, '--trust-project', '--no-session', '--timeout', '120', task.prompt],
    { ...process.env, FLAKELEDGER_CONFIG_DIR: join(cwd, '.git', 'live-config'), FLAKELEDGER_CONFIG_CONTENT: '{}' });
    stdout = agent.stdout ?? '';
    const changed = (git('diff', '--name-only', '-z') + git('ls-files', '--others', '-z')).split('\0').filter(Boolean);
    verified = agent.status === 0 && index === git('ls-files', '--stage') && matchesChanges(changed, task.changes);
    if (verified && task.test) {
      for (const file of changed) safePath(cwd, file);
      verified = run(process.execPath, ['--test', task.test]).status === 0
        && run(process.execPath, ['--input-type=module', '--eval', `import assert from 'node:assert/strict'; ${task.oracle}`]).status === 0;
      if (verified && task.id === 'new-function') {
        const source = join(cwd, 'math.mjs');
        const candidate = readFileSync(source);
        // The new test must detect a missing implementation as well as pass on the candidate.
        try {
          writeFileSync(source, task.files['math.mjs']);
          verified = run(process.execPath, ['--test', task.test]).status === 1;
        } finally {
          writeFileSync(source, candidate);
        }
      }
    }
  } catch {
    verified = false;
  } finally {
    await cleanupTemp(cwd);
  }
  return shapeResult(task.id, stdout, verified, (performance.now() - start) / 1000);
}

async function main() {
  const model = process.env.FL_LIVE_MODEL ?? 'groq/openai/gpt-oss-120b';
  const key = providerKey(model);
  if (key && !process.env[key]?.trim()) {
    console.log(`Skipping live check: ${key} is absent.`);
    return;
  }
  const results = [];
  for (const [i, task] of tasks.entries()) {
    if (i) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Number(process.env.FL_LIVE_PAUSE_MS ?? 25_000));
    results.push(await runTask(task, model));
  }
  const runs = safePath(root, 'runs');
  mkdirSync(runs, { recursive: true });
  const file = `v2-live-${new Date().toISOString().replaceAll(':', '-')}.json`;
  writeFileSync(safePath(runs, file), reportJson(results), { flag: 'wx' });
  console.log(`Live results saved to runs/${file}`);
  if (results.some(result => !result.pass)) process.exitCode = 1;
}

if (import.meta.main) await main();

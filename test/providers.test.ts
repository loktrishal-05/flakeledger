import { repository } from './fakes/repository.ts';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { isRetryingModelProvider, runAgent } from '@future-agi/omega-core';
import { PRESETS, createProvider, isGeminiEndpoint, listModels, pickDefaultModel, resolveModel } from '../src/agent/providers.ts';
import { main } from '../src/cli.ts';

function tempDir(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'flakeledger-providers-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('presets resolve to the expected adapters, URLs and environment variables', () => {
  const expected = [
    ['openai', 'https://api.openai.com/v1', 'OPENAI_API_KEY'],
    ['gemini', 'https://generativelanguage.googleapis.com/v1beta/openai', 'GEMINI_API_KEY'],
    ['groq', 'https://api.groq.com/openai/v1', 'GROQ_API_KEY'],
    ['openrouter', 'https://openrouter.ai/api/v1', 'OPENROUTER_API_KEY'],
    ['deepseek', 'https://api.deepseek.com/v1', 'DEEPSEEK_API_KEY'],
    ['mistral', 'https://api.mistral.ai/v1', 'MISTRAL_API_KEY'],
    ['nvidia', 'https://integrate.api.nvidia.com/v1', 'NVIDIA_API_KEY'],
    ['ollama', 'http://localhost:11434/v1', ''],
    ['anthropic', 'https://api.anthropic.com', 'ANTHROPIC_API_KEY'],
    ['scripted', '', ''],
  ] as const;
  for (const [id, baseUrl, keyEnv] of expected) {
    const preset = PRESETS[id]!;
    assert.equal(preset.apiKeyEnv, keyEnv || undefined);
    assert.ok(preset.label);
    const ref = `${id}/model`;
    const resolved = resolveModel(ref, {}, keyEnv ? { [keyEnv]: 'unit-test-key' } : {});
    assert.equal(resolved.providerId, id);
    assert.equal(resolved.baseUrl, baseUrl);
    assert.equal(resolved.type, id === 'anthropic' || id === 'scripted' ? id : 'openai-compatible');
    assert.equal(resolved.apiKey, keyEnv ? 'unit-test-key' : undefined);
    assert.equal(resolved.pricing, undefined);
    const provider = createProvider(resolved);
    assert.equal(provider.id, ref);
    assert.ok(isRetryingModelProvider(provider));
  }
});

test('resolution merges overrides and preserves slashes in model IDs', () => {
  const modelId = 'meta-llama/llama-4';
  const ref = `openrouter/${modelId}`;
  const resolved = resolveModel(ref, { providers: { openrouter: {
    baseUrl: 'https://models.example/v1/', apiKeyEnv: 'OVERRIDE_KEY', headers: { Accept: 'application/json' },
    models: { [modelId]: { contextWindow: 1234, maxOutput: 200, inputCostPerMTok: 0, outputCostPerMTok: 7 } },
  } } }, { OVERRIDE_KEY: 'sample' });
  assert.deepEqual(resolved, {
    ref, providerId: 'openrouter', modelId, type: 'openai-compatible', baseUrl: 'https://models.example/v1',
    apiKey: 'sample', headers: { Accept: 'application/json' }, contextWindow: 1234, maxOutput: 200,
    pricing: { inputCostPerMTok: 0, outputCostPerMTok: 7 }, script: undefined,
  });
  assert.equal(resolveModel('custom/m', { providers: {
    custom: { type: 'openai-compatible', baseUrl: 'http://localhost:8080' },
  } }, {}).baseUrl, 'http://localhost:8080');
  assert.throws(() => resolveModel('custom/m', { providers: { custom: {} } }, {}), /missing provider type/);
  assert.throws(() => resolveModel('constructor/m', {}, {}), /Unknown provider/);
  for (const ref of ['gemini', '/model', 'gemini/', 'openrouter/a//b', 'ollama/a\nb']) {
    assert.throws(() => resolveModel(ref, {}, {}), /Expected model reference/);
  }
  assert.throws(() => resolveModel('ollama/m', { providers: { ollama: { baseUrl: 'file:///model' } } }, {}),
    /HTTP\(S\) provider base URL/);
});

test('missing key diagnostics name the configured variable without revealing environment values', () => {
  assert.throws(() => resolveModel('groq/test', { providers: { groq: { apiKeyEnv: 'CUSTOM_KEY' } } },
    { OPENAI_API_KEY: 'unrelated-secret-value', CUSTOM_KEY: ' ' }), { message: 'Missing API key. Set CUSTOM_KEY.' });
});

test('default selection honors config and the full preset priority order', () => {
  const priority = ['gemini', 'groq', 'openrouter', 'openai', 'anthropic', 'deepseek', 'mistral', 'nvidia'];
  const env = Object.fromEntries(priority.map(id => [PRESETS[id]!.apiKeyEnv!, 'example']));
  assert.equal(pickDefaultModel({ model: 'scripted/offline' }, env), 'scripted/offline');
  for (const id of priority) {
    assert.equal(pickDefaultModel({}, env), `${id}/${PRESETS[id]!.model}`);
    delete env[PRESETS[id]!.apiKeyEnv!];
  }
  assert.equal(pickDefaultModel({}, env), null);
  assert.equal(pickDefaultModel({ providers: { gemini: { apiKeyEnv: 'CUSTOM_KEY' } } },
    { CUSTOM_KEY: 'example', GROQ_API_KEY: 'example' }), 'gemini/gemini-flash-latest');
});

test('scripted models stream through Omega, and handle invalid scripts', async t => {
  const script = join(tempDir(t), 'turns.json');
  writeFileSync(script, JSON.stringify([{ content: 'A scripted reply' }]));
  const ref = 'scripted/demo';
  const config = { providers: { scripted: { script } } };
  const provider = createProvider(resolveModel(ref, config, {}));
  const deltas: string[] = [];
  const output = await runAgent({ name: 'demo', model: provider.id, instructions: 'Respond.' }, 'Hi', {
    providers: [provider],
    run: { onModelStreamEvent(event) {
      if (event.kind === 'model.stream.delta' && typeof event.content === 'string') deltas.push(event.content);
    } },
  });
  assert.equal(output.content, 'A scripted reply');
  assert.ok(deltas.length > 1);
  assert.equal(deltas.join(''), 'A scripted reply');
  writeFileSync(script, '[]');
  assert.throws(() => createProvider(resolveModel(ref, config, {})), /nonempty array/);
  writeFileSync(script, '[');
  assert.throws(() => createProvider(resolveModel(ref, config, {})), /Cannot read scripted provider turns/);
  const offline = createProvider(resolveModel(ref, {}, {}));
  assert.match(String((await runAgent({ name: 'demo', model: offline.id, instructions: 'Respond.' }, 'Hi',
    { providers: [offline] })).content), /offline/);
});

test('remote discovery adds unique models and isolates HTTP failures and timeouts', async () => {
  const calls: string[] = [];
  const fetch: typeof globalThis.fetch = async (url, init) => {
    calls.push(String(url));
    assert.equal(init?.method, 'GET');
    if (String(url).startsWith('https://openrouter.ai')) {
      assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer mock-openrouter');
      return Response.json({ data: [{ id: 'meta-llama/llama-4' }, { id: 'google/gemini-2.5-flash' },
        { id: 'curated' }, { id: 'models/prefixed-model' }, { id: 123 }, { id: ' ' }, { id: 'a\nb' }, { id: 'mock-openrouter' }] });
    }
    if (String(url).startsWith('https://api.groq.com')) return new Response('private server body', { status: 401 });
    if (String(url).startsWith('https://api.openai.com')) {
      return { ok: true, json: () => new Promise(() => {}) } as Response;
    }
    if (String(url).startsWith('https://api.deepseek.com')) return Response.json({});
    throw new Error('private connection details');
  };
  const config = { providers: { openrouter: { models: { curated: { contextWindow: 8192 } } } } };
  const env = { OPENROUTER_API_KEY: 'mock-openrouter', GROQ_API_KEY: 'mock-groq', OPENAI_API_KEY: 'mock-openai',
    DEEPSEEK_API_KEY: 'mock-deepseek', MISTRAL_API_KEY: 'mock-mistral', ANTHROPIC_API_KEY: 'mock-anthropic' };
  await listModels(config, env, { fetch });
  assert.equal(calls.length, 0);
  const models = await listModels(config, env, { remote: true, fetch, timeoutMs: 25 });
  const refs = models.map(row => row.ref);
  assert.deepEqual(refs, [...new Set(refs)].sort((a, b) => a.localeCompare(b)));
  assert.deepEqual(models.find(row => row.source === 'remote'), {
    ref: 'openrouter/meta-llama/llama-4', provider: 'openrouter', hasKey: true, needsKey: true, source: 'remote',
  });
  assert.equal(models.find(row => row.ref === 'openrouter/curated')?.contextWindow, 8192);
  assert.ok(refs.includes('openrouter/prefixed-model'));
  assert.ok(!refs.some(ref => ref.includes('models/')));
  assert.deepEqual(Object.fromEntries(models.filter(row => row.error).map(row => [row.provider, row.error])), {
    deepseek: 'Invalid model discovery response', groq: 'Model discovery returned HTTP 401',
    mistral: 'Model discovery request failed', openai: 'Model discovery timed out',
  });
  assert.equal(calls.length, 5);
  assert.ok(calls.includes('https://openrouter.ai/api/v1/models'));
  assert.doesNotMatch(JSON.stringify(models), /private|mock-openrouter/);
});

test('discovery reports failures for custom providers without a model catalogue', async () => {
  const config = { providers: { custom: {
    type: 'openai-compatible' as const, apiKeyEnv: 'CUSTOM_KEY', baseUrl: 'https://private.example/v1',
  } } };
  const env = { CUSTOM_KEY: 'example' };
  const models = await listModels(config, env, {
    remote: true, fetch: async () => new Response(null, { status: 401 }),
  });
  assert.deepEqual(models.find(row => row.provider === 'custom'), {
    ref: 'custom', provider: 'custom', hasKey: true, needsKey: true, source: 'config', error: 'Model discovery returned HTTP 401',
  });
  const selected = await listModels({ ...config, model: 'custom/m' }, env);
  assert.deepEqual(selected.find(row => row.provider === 'custom'), {
    ref: 'custom/m', provider: 'custom', hasKey: true, needsKey: true, source: 'config',
  });
});

test('models CLI loads a temp config, prints JSON and text, and shows guidance without a default', async t => {
  const cwd = tempDir(t);
  const config = join(cwd, 'config.json');
  const originalEnv = process.env;
  process.env = { FLAKELEDGER_CONFIG_DIR: cwd, GROQ_API_KEY: 'cli-test-key' };
  t.after(() => { process.env = originalEnv; });
  const log = t.mock.method(console, 'log', () => {});
  const error = t.mock.method(console, 'error', () => {});
  async function run(...args: string[]) {
    log.mock.resetCalls();
    error.mock.resetCalls();
    const status = await main(args);
    const stdout = log.mock.calls.map(call => call.arguments.join(' ')).join('\n');
    const stderr = error.mock.calls.map(call => call.arguments.join(' ')).join('\n');
    return { status, stdout, stderr };
  }
  writeFileSync(config, JSON.stringify({
    model: 'scripted/demo', providers: { scripted: { script: 'turns.json', models: { demo: { contextWindow: 2048 } } } },
  }));
  const result = await run('models', '--json');
  assert.equal(result.status, 0, result.stderr);
  assert.doesNotMatch(result.stdout, /cli-test-key/);
  const { models, defaultModel, errors } = JSON.parse(result.stdout);
  assert.deepEqual(errors, []);
  assert.equal(defaultModel, 'scripted/demo');
  assert.deepEqual(models.find((row: { ref: string }) => row.ref === defaultModel), {
    ref: defaultModel, provider: 'scripted', hasKey: false, needsKey: false, contextWindow: 2048, source: 'config',
  });
  assert.match((await run('models')).stdout, /scripted\/demo\s+not needed\s+2048[\s\S]*Default model: scripted\/demo/);
  assert.match((await run('--help')).stdout, /models \[--remote\] \[--json\]/);
  assert.equal((await run('models', '--typo')).status, 2);
  writeFileSync(config, '{');
  assert.equal((await run('models', '--json')).status, 1);
  delete process.env.GROQ_API_KEY;
  writeFileSync(config, '{}');
  assert.match((await run('models')).stdout, /Default model: none\. Set a provider API key/);
});

test('Gemini endpoints get the thought-signature fallback, other hosts do not', () => {
  assert.equal(isGeminiEndpoint('https://generativelanguage.googleapis.com/v1beta/openai'), true);
  assert.equal(isGeminiEndpoint('https://api.groq.com/openai/v1'), false);
  assert.equal(isGeminiEndpoint('not a url'), false);
});

test('Tirion returns only the detached build diff and cleans up every turn', async t => {
  const { repoDir, git } = repository(t);
  const before = git('worktree', 'list', '--porcelain');
  const previous = process.env.FLAKELEDGER_TIRION;
  t.after(() => {
    if (previous === undefined) delete process.env.FLAKELEDGER_TIRION;
    else process.env.FLAKELEDGER_TIRION = previous;
  });
  process.env.FLAKELEDGER_TIRION = 'node test/fakes/fake-tirion.ts';
  const provider = createProvider(resolveModel('tirion/build', {}, {}), repoDir);
  const turn = async (prompt: string) => (await runAgent({ name: 'builder', model: provider.id,
    instructions: 'Build' }, prompt, { providers: [provider] })).content;
  assert.match(String(await turn('build')), /proposal.txt[\s\S]*\+new file/);
  assert.match(String(await turn('empty')), /no changes/);
  await assert.rejects(turn('fail'), /code 1/);
  await assert.rejects(turn('partial'), /did not complete/);
  assert.equal(git('worktree', 'list', '--porcelain'), before);
  assert.equal(git('status', '--porcelain'), '');
});

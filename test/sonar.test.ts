import assert from 'node:assert/strict';
import test from 'node:test';
import { gateStatus, pollGate, prCheckConclusion } from '../src/sonar.ts';

const headSha = 'a'.repeat(40);
const check = { name: 'SonarCloud Code Analysis', status: 'completed', head_sha: headSha,
  conclusion: 'success', app: { slug: 'sonarcloud' } };
const gh = async () => JSON.stringify({ check_runs: [check] });
const response = (status: string, revision?: string) => Response.json({ projectStatus: { status, revision } });
const poll = { headSha, pullRequest: 8, gh, timeoutMs: 500, initialDelayMs: 1 };

for (const [status, gate] of [['OK', 'pass'], ['ERROR', 'fail'], ['WARN', 'unknown'], ['NONE', 'unknown']] as const) {
  test(`project gate ${status} maps to ${gate}`, async () => {
    assert.equal(await gateStatus({ fetch: async () => response(status) }), gate);
  });
}

test('public request uses the default project, optional authentication and encoded selectors', async t => {
  const original = process.env.SONAR_TOKEN;
  t.after(() => {
    if (original === undefined) delete process.env.SONAR_TOKEN;
    else process.env.SONAR_TOKEN = original;
  });
  delete process.env.SONAR_TOKEN;
  const calls: [string, string | null][] = [];
  const fetcher: typeof fetch = async (url, init) => {
    calls.push([String(url), new Headers(init?.headers).get('Authorization')]);
    return response('NONE');
  };
  await gateStatus({ pullRequest: 8, fetch: fetcher });
  process.env.SONAR_TOKEN = 'example';
  await gateStatus({ projectKey: 'test', branch: 'fix/a&b', fetch: fetcher });
  await gateStatus({ publicOnly: true, fetch: fetcher });
  const endpoint = 'https://sonarcloud.io/api/qualitygates/project_status?projectKey=';
  assert.deepEqual(calls, [[`${endpoint}loktrishal-05_flakeledger&pullRequest=8`, null],
    [`${endpoint}test&branch=fix%2Fa%26b`, 'Bearer example'], [`${endpoint}loktrishal-05_flakeledger`, null]]);
});

test('HTTP 500, missing data, malformed JSON and fetch timeout are unknown', async () => {
  const requests: (typeof fetch)[] = [async () => new Response('OK', { status: 500 }),
    async () => Response.json({}), async () => new Response(''),
    async () => { throw new DOMException('Timeout', 'TimeoutError'); }];
  for (const fetch of requests) assert.equal(await gateStatus({ fetch }), 'unknown');
});

test('only an unambiguous completed SonarCloud check for the candidate can pass', async () => {
  let command: string[] = [];
  const run = (...checks: object[]) => prCheckConclusion(headSha, async (...args) => {
    command = args;
    return JSON.stringify({ check_runs: checks });
  });
  assert.equal(await run(check), 'pass');
  assert.equal(await run({ ...check, app: { slug: 'sonarqubecloud' } }), 'pass');
  assert.deepEqual(command, ['api', `repos/{owner}/{repo}/commits/${headSha}/check-runs`]);
  assert.equal(await run({ ...check, conclusion: 'failure' }), 'fail');
  for (const change of [{ name: 'CI' }, { head_sha: 'stale' }, { status: 'queued' },
    { conclusion: 'neutral' }, { app: { slug: 'other' } }]) {
    assert.equal(await run({ ...check, ...change }), 'unknown');
  }
  assert.equal(await run(check, check), 'unknown');
  assert.equal(await prCheckConclusion('invalid', gh), 'unknown');
  assert.equal(await prCheckConclusion(headSha, async () => 'bad'), 'unknown');
});

function listing(qualityGateStatus: string, sha = headSha) {
  return Response.json({ pullRequests: [
    { key: '9', commit: { sha: headSha }, status: { qualityGateStatus: 'OK' } },
    { key: '8', commit: { sha }, status: { qualityGateStatus } },
  ] });
}

test('head-bound PR list takes priority and fetches conditions only on failure', async () => {
  for (const status of ['OK', 'ERROR']) {
    const calls: string[] = [];
    const result = await pollGate({ ...poll, projectKey: 'shop & co', fetch: async url => {
      calls.push(new URL(String(url)).pathname + new URL(String(url)).search);
      if (calls.length === 1) return listing(status);
      return Response.json({ projectStatus: { status: 'ERROR', conditions: [
        { status: 'ERROR', metricKey: 'coverage', actualValue: '60', comparator: 'LT', errorThreshold: '80' },
      ] } });
    } });
    assert.equal(calls[0], '/api/project_pull_requests/list?project=shop+%26+co');
    assert.equal(calls.length, status === 'OK' ? 1 : 2);
    assert.equal(result.gate, status === 'OK' ? 'pass' : 'fail');
    assert.deepEqual(result.reasons, status === 'OK' ? [] : ['coverage: 60 (failed LT 80)']);
  }
});

test('stale PR and unbound status require a trusted check on this head', async () => {
  for (const slug of ['other', 'sonarqubecloud']) {
    const result = await pollGate({ ...poll, timeoutMs: 50, initialDelayMs: 1000,
      fetch: async url => String(url).includes('/project_pull_requests/') ? listing('OK', 'old') : response('OK'),
      gh: async () => JSON.stringify({ check_runs: [{ ...check, app: { slug } }] }) });
    assert.equal(result.gate, slug === 'other' ? 'unknown' : 'pass');
  }
});

test('poll retries unbound OK and stale status, then accepts exact revision', async () => {
  let attempts = 0;
  const result = await pollGate({ ...poll, gh: async () => '{}', fetch: async url => {
    if (String(url).includes('/project_pull_requests/')) return Response.json({ pullRequests: [] });
    attempts++;
    if (attempts === 1) return response('OK');
    return attempts === 2 ? response('ERROR', 'old') : response('OK', headSha);
  } });
  assert.equal(attempts, 3);
  assert.equal(result.gate, 'pass');
  assert.match(result.link, /pullRequest=8/);
});

test('deadline and cancellation leave no implicit success, even for a hanging dependency', async () => {
  const fetch = async () => new Promise<Response>(() => {});
  for (const options of [{ timeoutMs: 0 }, { timeoutMs: 10 }, { signal: AbortSignal.abort() }]) {
    assert.equal((await pollGate({ ...poll, fetch, ...options })).gate, 'unknown');
  }
  assert.equal((await pollGate({ ...poll, fetch: async () => response('OK'), gh: async () => '{}',
    initialDelayMs: 1000, timeoutMs: 20 })).gate, 'unknown');
});

test('SHA check is a fallback, not an override for explicit failure', async () => {
  assert.equal((await pollGate({ ...poll, fetch: async () => response('NONE') })).gate, 'pass');
  const failure = await pollGate({ ...poll, fetch: async () => response('ERROR', headSha) });
  assert.equal(failure.gate, 'fail');
  assert.deepEqual(failure.reasons, ['SonarCloud Code Analysis failed']);
});

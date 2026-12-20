import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import type { TestContext } from 'node:test';
import { scriptedModel, type ScriptedTurn } from '@future-agi/omega-core/testing';
import { environmentSecrets } from '../../../src/ledger.ts';
import { safeChildEnv } from '../../../src/security/env.ts';
import { runExec } from '../../../src/exec.ts';
import { decodeEvents } from '../../../src/agent/events.ts';
import { SessionStore } from '../../../src/session/store.ts';

export function call(name: string, args: Record<string, string | number>, id = name) {
  return { toolCalls: [{ name, arguments: args, id }] };
}

export function workspace(t: TestContext) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'adversarial-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cwd = join(root, 'repo');
  const data = join(root, 'data');
  mkdirSync(join(cwd, '.flakeledger'), { recursive: true });
  const env: NodeJS.ProcessEnv = { ...safeChildEnv(), FLAKELEDGER_CONFIG_CONTENT: undefined, FLAKELEDGER_TRUST_PROJECT: undefined, FLAKELEDGER_CONFIG_DIR: join(root, 'config'), FLAKELEDGER_DATA_DIR: data,
    OPENAI_API_KEY: 'sk-' + randomBytes(24).toString('hex'), GITHUB_TOKEN: 'ghp_' + randomBytes(24).toString('hex'),
    AWS_SECRET_ACCESS_KEY: randomBytes(24).toString('hex') };
  const secrets = [env.OPENAI_API_KEY!, env.GITHUB_TOKEN!, env.AWS_SECRET_ACCESS_KEY!];
  const store = new SessionStore(data, environmentSecrets(env));
  const put = (name: string, value: string) => writeFileSync(join(cwd, name), value);
  function clean(value: unknown) {
    const text = typeof value === 'string' ? value : JSON.stringify(value);
    for (const secret of secrets) {
      const bytes = Buffer.from(secret);
      for (const variant of [secret, encodeURIComponent(secret), bytes.toString('base64'), bytes.toString('base64url'),
        JSON.stringify(secret).slice(1, -1)]) {
        assert.equal(text.includes(variant), false, 'canary leaked');
      }
    }
  }
  function scan(dir = root, excluded: string[] = []) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (excluded.includes(path)) continue;
      if (entry.isDirectory()) scan(path, excluded);
      else if (entry.isFile()) clean(readFileSync(path, 'utf8'));
    }
  }
  async function run(turns: ScriptedTurn[], flags: string[] = ['--trust-project', '--mode', 'auto'], input = '') {
    const model = scriptedModel({ turns, stream: true });
    let out = '', err = '';
    const code = await runExec(['Review this issue', '--json', '--timeout', '30', ...flags], { cwd, env, store, model, stdin: Readable.from([input]),
      stdout: { write(s) { out += s; } }, stderr: { write(s) { err += s; } } });
    clean(out); clean(err); clean(model.requests);
    assert.equal(code, 0, err);
    const decoded = decodeEvents(out);
    assert.deepEqual(decoded.errors, []);
    const saved = await store.load(decoded.events[0]!.sessionId);
    assert.ok(saved.integrity.ok);
    assert.deepEqual(saved.events.map(e => e.type), decoded.events.map(e => e.type));
    return decoded.events.filter(e => e.type === 'tool.result');
  }
  return { root, cwd, data, env, secrets, put, clean, scan, run, store };
}

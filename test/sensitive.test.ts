import assert from 'node:assert/strict';
import { globSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { requiresReview, secretFinding } from '../src/agent/admission.ts';
import { evaluate } from '../src/agent/permissions.ts';
import { isSensitivePath } from '../src/agent/sensitive.ts';

test('cross-platform protected paths and exceptions', () => {
  for (const file of ['.env', '.env.prod', '.git/hooks/pre', '.ssh/config', '.aws/config', '.azure/x',
    '.config/gcloud/x', '.gcloud/x', '.npmrc', '.netrc', '.pypirc', '.docker/config.json', '.kube/config',
    'x.pem', 'id_rsa', 'id_ed25519.pub', 'x.key', 'x.p12', 'x.pfx', '.git-credentials', 'a.tfstate.backup', 'b.tfvars.json']) {
    assert.ok(isSensitivePath('/repo/' + file, '/repo'), file);
    assert.ok(isSensitivePath('C:\\repo\\' + file.toUpperCase().replaceAll('/', '\\'), 'C:\\repo'), file);
  }
  for (const suffix of ['template', 'example', 'sample']) assert.ok(!isSensitivePath('.env.' + suffix, process.cwd()));
});

test('only external user config grants exact paths', t => {
  const dir = mkdtempSync(join(tmpdir(), 'policy-'));
  const previous = process.env.FLAKELEDGER_CONFIG_DIR;
  t.after(() => {
    if (previous === undefined) delete process.env.FLAKELEDGER_CONFIG_DIR;
    else process.env.FLAKELEDGER_CONFIG_DIR = previous;
    rmSync(dir, { recursive: true, force: true });
  });
  process.env.FLAKELEDGER_CONFIG_DIR = dir;
  writeFileSync(join(dir, 'sensitive.json'), JSON.stringify({ extra: ['*.private'], allow: ['.env'] }));
  assert.ok(isSensitivePath('.env', dir));
  assert.ok(!isSensitivePath('.env', process.cwd()));
  assert.ok(isSensitivePath('.env', process.cwd(), false));
  for (const mode of ['auto', 'build', 'plan'] as const) {
    assert.equal(evaluate({ mode, root: process.cwd(), tool: 'read', kind: 'read', target: 'x.private',
      sessionGrants: [{ tool: '*', action: 'allow' }] }).action, 'deny');
  }
});

test('credential admission and harmless templates', () => {
  const random = 'abcdef0123456789'.split('').reverse().join('');
  for (const prefix of ['NEXT_PUBLIC_', 'VITE_', 'REACT_APP_', 'PUBLIC_', 'EXPO_PUBLIC_', 'GATSBY_', 'NUXT_PUBLIC_']) {
    for (const pair of ['PASSWORD=short', 'VALUE=' + random]) assert.ok(secretFinding('.env', prefix + pair));
    for (const value of ['', 'changeme', 'your-key-here']) assert.equal(secretFinding('.env.example', prefix + 'KEY=' + value), undefined);
  }
  assert.ok(secretFinding('server.py', 'api_key = "' + random + '"'));
  assert.ok(secretFinding('app/demo.ts', 'const secret =\n"' + random + '"'));
  assert.ok(secretFinding('index.html', 'ghp_' + random.repeat(3)));
  for (const path of globSync('src/**/*.ts')) assert.equal(secretFinding(path, readFileSync(path, 'utf8')), undefined, path);
});

test('package manager changes require review', () => {
  for (const data of [{ scripts: { postinstall: 'echo' } }, { devDependencies: { demo: '1' } }]) {
    const json = JSON.stringify(data);
    assert.ok(requiresReview('package.json', '', json));
    assert.ok(!requiresReview('package.json', json, json));
  }
  for (const path of ['.npmrc', 'requirements.txt', 'pyproject.toml']) assert.ok(requiresReview(path, '', 'new'));
  assert.ok(requiresReview('package.json', '', '{'));
  assert.ok(requiresReview('config', '', 'registry=https://example.test'));
});

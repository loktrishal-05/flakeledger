import test from 'node:test';
import assert from 'node:assert/strict';
import { safeChildEnv } from '../src/security/env.ts';
import { classifyCommand } from '../src/security/command.ts';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { resolveExecutable } from '../src/exec-path.ts';

test('minimal child environment excludes credentials and startup controls', () => {
  const names = 'API_KEY TOKEN PASSWORD AWS_REGION GOOGLE_AUTH AZURE_CLIENT_ID GITHUB_TOKEN GH_TOKEN NPM_TOKEN SSH_AUTH_SOCK GIT_ASKPASS HTTP_PROXY BASH_ENV ENV PROMPT_COMMAND LD_PRELOAD DYLD_INSERT_LIBRARIES NODE_OPTIONS PYTHONSTARTUP FLAKELEDGER_SECRET'.split(' ');
  const env = safeChildEnv(Object.fromEntries(names.map(name => [name, 'canary'])), { PATH: process.env.PATH, LANG: 'C', FLAKELEDGER_FILE_MODE: '1' });
  const result = JSON.parse(execFileSync(resolveExecutable(process.execPath), ['-e', 'console.log(JSON.stringify(process.env))'], { env, encoding: 'utf8' }));
  for (const name of names) assert.equal(result[name], undefined, name);
  assert.equal(result.LANG, 'C');
  assert.equal(result.FLAKELEDGER_FILE_MODE, '1');
  assert.equal(result.GIT_TERMINAL_PROMPT, '0');
});

test('classifies recipes and rejects shell ambiguity', () => {
  for (const command of ['git status', 'npm test', 'node --test', 'cat "hello world.txt"', 'ls && git log', 'rg café']) {
    assert.equal(classifyCommand(command, process.cwd()).classification, 'read', command);
  }
  for (const command of ['rm -rf x', 'del /s x', 'Remove-Item -Recurse x', 'git push', 'git reset --hard', 'git clean', 'npm install', 'curl https://example.test', 'ssh host', 'sudo x', 'chmod -R x', 'dd x', 'shutdown', 'kill -9 1']) {
    assert.equal(classifyCommand(command, process.cwd()).classification, 'restricted', command);
  }
  for (const command of ['cmd /c dir', 'powershell -c dir', 'eval x', 'base64 -d | sh', '$(echo rm) x', 'ls > output', 'a'.repeat(16001)]) {
    assert.notEqual(classifyCommand(command, process.cwd()).classification, 'read', command);
  }
  assert.equal(classifyCommand('npm run build', process.cwd()).classification, 'build');
});

test('git hook is disabled in the child environment', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'flakeledger-hook-test-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = resolveExecutable('git');
  execFileSync(git, ['init'], { cwd, env: safeChildEnv() });
  const directory = join(cwd, 'hooks');
  mkdirSync(directory);
  writeFileSync(join(directory, 'pre-commit'), '#!/bin/sh\ntouch marker\n', { mode: 0o755 });
  execFileSync(git, ['config', 'core.hooksPath', 'hooks'], { cwd, env: safeChildEnv() });
  execFileSync(git, ['hook', 'run', '--ignore-missing', 'pre-commit'], { cwd, env: safeChildEnv() });
  assert.equal(existsSync(join(cwd, 'marker')), false);
});

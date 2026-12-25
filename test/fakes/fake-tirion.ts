import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';

const args = process.argv.slice(2);
if (args[0] === 'secrets' && args[1] === 'scan') {
  assert.ok(args.includes('--json'));
  const findings = existsSync(join(args[2]!, 'finding.txt')) ? [{ location: 'private' }] : [];
  console.log(JSON.stringify({ data: { complete: true, findings, omitted_findings: 0 } }));
  process.exit(findings.length ? 1 : 0);
}
const path = args[1]!;
if (args.includes('--mode')) {
  assert.deepEqual(args, ['--prompt', '-', '--format', 'result-json', '--access', 'workspace', '--mode', 'build',
    '--prompt-permission-mode', 'auto-approve-ask', '--no-subagents', '--timeout', '2', '-C', process.cwd()]);
} else {
  assert.ok(path === '-' || path.startsWith('@'));
  assert.deepEqual(args, ['--prompt', path, '--format', 'result-json', '--access', 'workspace',
    '--prompt-permission-mode', 'fail-on-ask', '--no-subagents', '--timeout', args[10], '--cd', process.cwd(), '--shell-sandbox', 'required']);
  assert.ok(Number(args[10]) > 0);
}
for (const key of Object.keys(process.env)) {
  // macOS adds this to every process itself; no parent can filter it out.
  if (process.platform === 'darwin' && key === '__CF_USER_TEXT_ENCODING') continue;
  assert.match(key, /^(PATH|PATHEXT|SystemRoot|ComSpec|TEMP|TMP|HOME|USERPROFILE|APPDATA|LOCALAPPDATA|LANG|TZ|TIRION_.*)$/i);
  assert.doesNotMatch(key, /_(TOKEN|KEY|PAT|SECRET)$/i);
}
for (const key of ['GEMINI_API_KEY', 'GITHUB_PAT', 'GIT_CONFIG_VALUE_0', 'OTHER_VARIABLE']) {
  assert.equal(process.env[key], undefined);
}
const input = readFileSync(path === '-' ? 0 : path.slice(1));
const prompt = input.toString('utf8');
if (prompt.startsWith('Implement the latest user request')) {
  const request = JSON.parse(prompt.slice(prompt.indexOf('\n') + 1)).at(-1).content;
  if (request === 'build') writeFileSync('proposal.txt', 'new file\n');
  if (request === 'fail') process.exitCode = 1;
  console.log(JSON.stringify({ session_id: 'fake', outcome: { status: request === 'partial' ? 'incomplete' : 'completed' } }));
  process.exit();
}
const data = JSON.parse(prompt.split('<untrusted-data>\n')[1]!.split('\n</untrusted-data>')[0]!);
assert.equal(path, '-');
if (process.env.TIRION_FAKE_PROMPT) writeFileSync(process.env.TIRION_FAKE_PROMPT, input);
const requested = process.env.TIRION_FAKE_EXIT;
const mode = requested === 'empty-once' ? (prompt.includes('(attempt 1)') ? 'empty' : undefined) : requested;
if (requested === 'empty-once') assert.equal(args[10], '600');
const finalText = mode === 'missing' ? 'No changes made. No active task instructions were provided.' : mode === 'empty' ? 'Awaiting confirmation. sk-' + 'y'.repeat(30) + ' ' + 'x'.repeat(600) : 'Fixed!';
const marker = `${process.env.TIRION_FAKE_PROMPT}.retry`;
if (mode === 'missing') {
  console.error('discard' + '€'.repeat(1200) + ' sk-' + 'y'.repeat(30));
} else if (mode === 'hang') {
  const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)'], { stdio: 'inherit' });
  writeFileSync(`${marker}.pid`, String(child.pid));
  setTimeout(() => {}, 30000);
} else if (mode === 'retry' && !existsSync(marker)) {
  writeFileSync(marker, '75');
  process.exitCode = 75;
} else if (mode === 'repair-shop') {
  const file = 'src/catalog.js';
  assert.deepEqual(data.allowedFiles, ['test/catalog.test.js', file]);
  writeFileSync(file, readFileSync(file, 'utf8').replace('a.price - b.price', 'a.price - b.price || a.sku.localeCompare(b.sku)'));
} else if (mode?.startsWith('repair-random')) {
  const file = data.allowedFiles[1];
  assert.equal(file, 'fixture/flaky/random.ts');
  const source = readFileSync(file, 'utf8');
  if (data.previous?.sonarIssues) {
    assert.match(prompt, /Keep the existing fix/);
    assert.equal(data.previous.sonarIssues, `${file}:1 ts:S1 MAJOR Remove unused import`);
    assert.match(source, /return titles.filter/);
    if (mode === 'repair-random-guard' && prompt.includes('(attempt 2)')) {
      appendFileSync(data.file, '\ntest.skip("disabled", () => {});\n');
    } else if (mode === 'repair-random-replay' && prompt.includes('(attempt 2)')) {
      writeFileSync(file, source.replace('return titles.filter', 'return [].filter'));
    } else {
      if (mode === 'repair-random-guard') assert.equal(data.previous.guardRule, 'skip');
      if (mode === 'repair-random-replay') assert.match(data.previous.replayTail, /Seed 4:/);
      writeFileSync(file, source.replace("import { shuffled } from '../rng.ts';\n", ''));
    }
  } else {
    writeFileSync(file, source.replace('shuffled(titles.filter(title => title.includes(query)), random)',
      'titles.filter(title => title.includes(query))'));
  }
} else if (mode === 'guards') {
  const patches = ['test.skip("disabled", () => {});', 'test("other", { retries: 2 }, () => {});', 'test.only("exclusive", () => {});'];
  const attempt = Number(prompt.match(/attempt (\d)/)?.[1]);
  if (attempt > 1) assert.equal(data.previous.guardRule, attempt === 2 ? 'skip' : 'retry');
  appendFileSync(data.file, `\n${patches[attempt - 1]}\n`);
} else if (mode === 'signed-out') {
  console.error('error: Your sign-in was revoked · sign in again (refresh_token_invalidated)');
  process.exitCode = 1;
} else if (mode && mode !== 'retry' && mode !== 'empty' && mode !== 'incomplete') {
  process.exitCode = Number(mode);
} else if (mode !== 'empty') {
  appendFileSync(data.allowedFiles[1], '\n// canned candidate\n');
}
if (mode !== 'hang') {
  console.log('Tirion starting');
  console.log(JSON.stringify({ schema_version: 1, session_id: 'fake-session',
    outcome: { status: mode === 'incomplete' ? 'incomplete' : 'completed' }, exit_code: process.exitCode ?? 0,
    exit_classification: process.exitCode ? 'error' : 'success', final_text: finalText, stop_reason: 'end_turn',
    tools: { calls: 1, successes: 1, errors: 0, denials: 0 }, permissions: {},
    usage: { turn: { input_tokens: 3 }, session: { input_tokens: 42, output_tokens: 9 } },
    provider: 'fake', effective_model: 'fixture-model' }));
}

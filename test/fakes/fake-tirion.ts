import assert from 'node:assert/strict';
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';

const args = process.argv.slice(2);
const path = args[1]!;
assert.ok(path.startsWith('@'));
assert.deepEqual(args, ['--prompt', path, '--format', 'result-json', '--access', 'auto',
  '--prompt-permission-mode', 'fail-on-ask', '--no-subagents', '--timeout', args[10], '--cd', process.cwd()]);
assert.ok(Number(args[10]) > 0);
assert.ok(!Object.keys(process.env).some(key => /(GH|GITHUB|SONAR).*TOKEN|_TOKEN$/i.test(key)));
const prompt = readFileSync(path.slice(1), 'utf8');
const data = JSON.parse(prompt.split('<untrusted-data>\n')[1]!.split('\n</untrusted-data>')[0]!);
if (process.env.FAKE_PROMPT) writeFileSync(process.env.FAKE_PROMPT, prompt);
const mode = process.env.FAKE_EXIT;
const marker = `${process.env.FAKE_PROMPT}.retry`;
if (mode === 'retry' && !existsSync(marker)) {
  writeFileSync(marker, '75');
  process.exitCode = 75;
} else if (mode === 'guards') {
  const patches = ['test.skip("disabled", () => {});', 'test("other", { retries: 2 }, () => {});', 'test.only("exclusive", () => {});'];
  const attempt = Number(prompt.match(/attempt (\d)/)?.[1]);
  if (attempt > 1) assert.equal(data.previous.guardRule, attempt === 2 ? 'skip' : 'retry');
  appendFileSync(data.file, `\n${patches[attempt - 1]}\n`);
} else if (mode && mode !== 'retry' && mode !== 'empty') {
  process.exitCode = Number(mode);
} else if (mode !== 'empty') {
  appendFileSync(data.allowedFiles[1], '\n// canned candidate\n');
}
console.log(JSON.stringify({ session_id: 'fake-session', outcome: 'completed', final_text: 'Fixed!', usage: { input_tokens: 42 } }));

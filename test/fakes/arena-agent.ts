import assert from 'node:assert/strict';
import { appendFileSync, readFileSync } from 'node:fs';

const args = process.argv.slice(2);
if (args[0] === '--version') {
  console.log('fake 1.0');
  process.exit(0);
}
if (args[0] !== '--prompt') {
  assert.equal(process.env.TIRION_FAKE_SECRET, undefined);
  assert.equal(process.env.TIRION_SOMETHING, undefined);
  if (!args.includes('--help') && args[0] !== 'models') {
    const prompt = readFileSync(0, 'utf8');
    assert.ok(!args.includes(prompt));
    if (prompt.includes('<untrusted-data>')) {
      const data = JSON.parse(prompt.split('<untrusted-data>\n')[1]!.split('\n</untrusted-data>')[0]!);
      if (args[0] === '-p' && data.hypothesis === 'clock') {
        appendFileSync(data.allowedFiles[1], '\n// fake repaired\n');
        process.exitCode = 1;
      } else appendFileSync(data.file, '\ntest.skip("disabled", () => {});\n');
    } else assert.ok(prompt === 'Reply with the word ok. Do not edit files.' || prompt === 'fake prompt\nλ'.repeat(3000));
  }
  if (args[0] === 'models') console.log('opencode/deepseek-v4.1-flash-free');
  else if (args.includes('--help')) console.log('--auto');
  else if (args[0] === 'run') {
    assert.equal(JSON.parse(process.env.OPENCODE_CONFIG_CONTENT!).permission.external_directory, 'deny');
    assert.ok(args.includes('--auto'));
    console.log(JSON.stringify({ type: 'step_finish', part: { id: 'a', tokens: { input: 12, output: 3 }, reason: 'stop' } }));
  } else if (args[0] === '-a') {
    assert.equal(args[args.indexOf('-C') + 1], process.cwd());
    assert.ok(args.includes('--ephemeral'));
    assert.ok(args.includes('--ignore-user-config'));
    assert.ok(args.includes('--model'));
    console.log(JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 12, output_tokens: 3 } }));
    console.log('x'.repeat(1024 * 1024));
  } else {
    assert.equal(args[0], '-p');
    assert.ok(args.includes('dontAsk'));
    console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, padding: 'x'.repeat(1100000), usage: { input_tokens: 12, output_tokens: 3 } }));
  }
} else {
  const prompt = readFileSync(args[1]!.slice(1), 'utf8');
  const data = prompt === 'Reply with the word ok. Do not edit files.' ? { hypothesis: 'order' } :
    JSON.parse(prompt.split('<untrusted-data>\n')[1]!.split('\n</untrusted-data>')[0]!);
  if (data.hypothesis === 'order') {
    if (data.previous) assert.match(data.previous.replayTail, /made no file changes/);
  } else if (data.hypothesis === 'timing') {
    if (data.previous) assert.equal(data.previous.guardRule, 'skip');
    appendFileSync(data.file, '\ntest.skip("disabled", () => {});\n');
  } else {
    if (data.previous) assert.match(data.previous.replayTail, /Seed 4: seeded failure/);
    appendFileSync(data.allowedFiles[1], data.previous ? '\n// fake repaired\n' : '\n// fake proposal\n');
  }
  console.log(JSON.stringify({ session_id: 'fake', padding: 'x'.repeat(1100000), outcome: { status: 'completed' }, final_text: 'Fixed!',
    effective_model: 'fake', usage: { session: { input_tokens: 8, output_tokens: 2, estimated_usd_micros: 20, subscription_covered: true } } }));
}

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import pkg from '../package.json' with { type: 'json' };
import { main } from '../src/cli.ts';

test('--version prints the package version', (t) => {
  const log = t.mock.method(console, 'log', () => {});
  assert.equal(main(['--version']), 0);
  assert.deepEqual(log.mock.calls.map((call) => call.arguments), [[pkg.version]]);
});

test('--help and no arguments distinguish implemented and planned commands', (t) => {
  const output: string[] = [];
  t.mock.method(console, 'log', (text: string) => output.push(text));
  assert.equal(main(['--help']), 0);
  assert.equal(main([]), 0);
  const [help] = output;
  assert.ok(help);
  assert.deepEqual(output, [help, help]);
  assert.match(help, /run --run-dir runs\/<id> --minutes N/);
  assert.match(help, /run .*--no-fix/);
  assert.match(help, /resume .*--no-fix/);
  assert.match(help, /redteam \[--out runs\/redteam\.json\]/);
  assert.match(help, /not yet implemented\):\n  chaos$/);
  assert.match(help, /doctor\n  watch <run-dir>\n  verify-run --run-dir runs\/<id>/);
  assert.match(help, /--max-tirion-calls N/);
  assert.match(help, /--heartbeat-sec N/);
  assert.match(help, /--fix-timeout-sec N \(default 600, minimum 60/);
  for (const name of ['run', 'resume', 'report', 'chaos', 'redteam', 'doctor', 'verify-run']) {
    assert.ok(help.split(/[\s,]+/).includes(name), `Missing command: ${name}`);
  }
});

for (const [flag, extra] of [['--version', 'bogus'], ['--help', 'extra']] as const) {
  test(`${flag} rejects extra arguments`, (t) => {
    const log = t.mock.method(console, 'log', () => {});
    const errors: string[] = [];
    t.mock.method(console, 'error', (text: string) => errors.push(text));
    assert.equal(main([flag, extra]), 2);
    assert.equal(log.mock.callCount(), 0);
    assert.deepEqual(errors, [`${flag} does not accept extra arguments.`]);
  });
}

test('the executable routes output and returns the CLI exit status', () => {
  function run(arg: string) {
    const result = spawnSync(process.execPath, ['bin/flakeledger.ts', arg], {
      encoding: 'utf8',
      // Older Node releases warn about experimental type stripping on stderr.
      env: { ...process.env, NODE_NO_WARNINGS: '1' },
    });
    assert.ifError(result.error);
    return result;
  }

  const version = run('--version');
  assert.equal(version.status, 0);
  assert.equal(version.stdout, `${pkg.version}\n`);
  assert.equal(version.stderr, '');

  const help = run('--help');
  assert.equal(help.status, 0);
  assert.match(help.stdout, /^Usage: flakeledger \[--help \| --version\]/);
  assert.equal(help.stderr, '');

  const unknown = run('bogus');
  assert.equal(unknown.status, 2);
  assert.equal(unknown.stdout, '');
  assert.equal(unknown.stderr, 'Unknown command: bogus. See --help.\n');
});

test('unknown commands and argument errors scrub and bound stderr', async t => {
  const errors: string[] = [];
  t.mock.method(console, 'error', (text: string) => errors.push(text));
  const value = 'ghp_' + 'example'.repeat(4) + ' ' + 'x'.repeat(400);
  assert.equal(await main([value]), 2);
  assert.equal(await main(['run', `--${value}`]), 2);
  assert.equal(errors.length, 2);
  for (const message of errors) {
    assert.match(message, /\[REDACTED\]/);
    assert.doesNotMatch(message, /example/);
    assert.ok(message.length <= 300);
  }
});

test('invalid shift options fail before starting work', async t => {
  const errors = t.mock.method(console, 'error', () => {});
  assert.equal(await main(['run']), 2);
  assert.equal(await main(['doctor', 'extra']), 2);
  assert.equal(await main(['verify-run', '--run-dir', '../outside']), 2);
  for (const flag of ['--max-tirion-calls=-1', '--max-tirion-calls=1.2', '--heartbeat-sec=0', '--heartbeat-sec=Infinity',
    '--fix-timeout-sec=59', '--fix-timeout-sec=60.5', '--fix-timeout-sec=NaN', '--fix-timeout-sec=2147483']) {
    assert.equal(await main(['run', '--run-dir', 'invalid', '--minutes', '1', flag]), 2);
  }
  assert.equal(await main(['run', '--run-dir', '../outside', '--minutes', '1']), 2);
  const conflict = await main(['run', '--run-dir', 'runs/conflict', '--minutes', '1', '--publish', '--no-publish']);
  assert.equal(conflict, 2);
  assert.match(String(errors.mock.calls.at(-1)?.arguments[0]), /Conflicting publish options/);
  assert.equal(await main(['run', '--run-dir', 'invalid', '--minutes', '-1']), 2);
  assert.equal(await main(['report', '--run-dir', 'invalid', '--max-seed', '1']), 2);
  assert.equal(await main(['resume', '--unknown']), 2);
  for (const n of ['0', '-1', '1.5', 'NaN', '9007199254740992']) {
    assert.equal(await main(['resume', '--run-dir', 'invalid', `--chaos-kill-after=${n}`]), 2);
    assert.equal(await main(['run', '--run-dir', 'invalid', '--minutes', '1', `--slice-seeds=${n}`]), 2);
  }
  assert.equal(await main(['report', '--run-dir', 'invalid', '--chaos-kill-after', '1']), 2);
  assert.equal(await main(['report', '--run-dir', 'invalid', '--chaos-kill-at', 'attempt-done']), 2);
  assert.equal(await main(['resume', '--run-dir', 'invalid', '--chaos-kill-at=unknown']), 2);
});

test('an unknown command reports an error and returns 2', (t) => {
  const errors: string[] = [];
  t.mock.method(console, 'error', (text: string) => errors.push(text));
  assert.equal(main(['bogus']), 2);
  assert.deepEqual(errors, ['Unknown command: bogus. See --help.']);
});

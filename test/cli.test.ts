import assert from 'node:assert/strict';
import test from 'node:test';
import pkg from '../package.json' with { type: 'json' };
import { main } from '../src/cli.ts';

test('--version prints the package version', (t) => {
  const log = t.mock.method(console, 'log', () => {});
  assert.equal(main(['--version']), 0);
  assert.deepEqual(log.mock.calls.map((call) => call.arguments), [[pkg.version]]);
});

test('--help and no arguments identify all commands as planned', (t) => {
  const output: string[] = [];
  t.mock.method(console, 'log', (text: string) => output.push(text));
  assert.equal(main(['--help']), 0);
  assert.equal(main([]), 0);
  const [help] = output;
  assert.ok(help);
  assert.deepEqual(output, [help, help]);
  assert.match(help, /not yet implemented/);
  for (const name of ['run', 'resume', 'report', 'chaos', 'redteam', 'doctor', 'verify-run']) {
    assert.ok(help.split(/[\s,]+/).includes(name), `Missing command: ${name}`);
  }
});

test('an unknown command reports an error and returns 2', (t) => {
  const errors: string[] = [];
  t.mock.method(console, 'error', (text: string) => errors.push(text));
  assert.equal(main(['bogus']), 2);
  assert.deepEqual(errors, ['Unknown command: bogus. See --help.']);
});

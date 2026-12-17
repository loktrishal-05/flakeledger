import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { main } from '../src/cli.ts';
import { allowedEdits } from '../src/fixer.ts';
import { readAttempts, readLedger, readManifest } from '../src/run-data.ts';
import reporter from '../src/reporter.ts';
import { fileReport, runFile } from '../src/runner.ts';
import { runShift } from '../src/shift.ts';
import { cleanOrigin, loadTarget, repositoryRoot } from '../src/target.ts';
import { repository } from './fakes/repository.ts';

process.env.FLAKELEDGER_ALLOW_ABSOLUTE_RUNDIR = '1';
process.env.FLAKELEDGER_TIRION = 'node test/fakes/fake-tirion.ts';
process.env.TIRION_FAKE_EXIT = 'repair-shop';
process.env.FLAKELEDGER_GH = 'node test/fakes/fake-gh.ts';

for (const key of [undefined, 'demo_shop']) test(`demo checkout: hunt, replay and publish in target cwd (Sonar: ${key ?? 'missing'})`, async t => {
  const { repoDir, baseCommit, git } = repository(t, false, true);
  if (key) {
    const path = join(repoDir, 'flakeledger.json');
    writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(path, 'utf8')), sonarProjectKey: key }));
  }
  const runDir = join(repoDir, 'run');
  const remote = join(repoDir, 'remote');
  git('remote', 'add', 'origin', 'git@example.invalid:demo/shop.git');
  let refLine = '';
  const polls: (string | null)[] = [];
  const report = await runShift({ repoDir, runDir, allowDirty: Boolean(key), minutes: 3, maxSeed: 2, maxTirionCalls: 1, publish: true,
    sonarFetch: async url => {
      polls.push(new URL(String(url)).searchParams.get('project'));
      return Response.json({ pullRequests: [{ key: '1', commit: { sha: readFileSync(remote, 'utf8') },
        status: { qualityGateStatus: 'OK' } }] });
    },
    async gitRemote(...args) {
      if (args[0] === 'ls-remote') return refLine;
      assert.equal(args[0], 'push');
      const [sha, ref] = args[2]!.split(':');
      writeFileSync(remote, sha!, { flag: 'wx' });
      refLine = `${sha}\t${ref}`;
      return '';
    } });
  const manifest = readManifest(runDir);
  assert.equal(manifest.commit, baseCommit);
  assert.equal(manifest.dirty, Boolean(key));
  assert.equal(manifest.origin, 'git@example.invalid:demo/shop.git');
  assert.equal(git('rev-parse', 'HEAD'), baseCommit);
  assert.equal(readAttempts(runDir).length, 10);
  assert.match(report, /intermittent: 3, consistently_failing: 1, not_reproduced: 1/);
  assert.match(report, /\nMATCH\n/);
  const events = readLedger(runDir, 'events');
  assert.equal(events.filter(e => e.action === 'verification_sample').length, 22);
  const published = events.findLast(e => e.action === 'publication_finished');
  assert.equal(published?.gate, key ? 'pass' : 'unknown');
  assert.equal(published?.state, key ? 'READY_FOR_REVIEW' : 'NEEDS_REVIEW');
  assert.deepEqual(polls, key ? [key] : []);
  const calls = JSON.parse(readFileSync(join(repoDir, 'calls.json'), 'utf8'));
  const create = calls.find((args: string[]) => args[1] === 'create');
  assert.ok(create);
  assert.match(create[create.indexOf('--head') + 1], /^fix\/catalog-[a-f0-9]{12}$/);
  assert.equal(create[create.indexOf('--title') + 1], 'Fix flaky test: test/catalog.test.js');
  const body = create[create.indexOf('--body') + 1];
  if (key) assert.match(body, /awaiting SonarQube/);
  else {
    assert.ok(body.includes('SonarQube gate: unknown (not configured for this repository)'));
    assert.doesNotMatch(body, /awaiting/i);
  }
  assert.equal(await main(['verify-run', '--repo', repoDir, '--run-dir', runDir]), 0);
});

test('CLI uses file IDs, reports unknown seeding and preserves unscored evidence on resume', async t => {
  const { repoDir } = repository(t, false, true);
  const runDir = join(repoDir, 'results');
  const args = ['--repo', repoDir, '--run-dir', runDir];
  const config = join(repoDir, 'flakeledger.json');
  const data = { tests: ['test/total.test.js'], allowedEdit: 'test-and-imports', sonarProjectKey: 'demo_shop' };
  writeFileSync(config, JSON.stringify(data));
  const run = ['run', ...args, '--max-seed', '1', '--minutes', '1', '--no-fix'];
  assert.equal(await main(run), 1);
  assert.equal(existsSync(join(runDir, 'manifest.json')), false);
  assert.equal(await main([...run, '--allow-dirty']), 0);
  assert.equal(await main(['resume', ...args, '--no-fix', '--allow-dirty']), 0);
  assert.equal(readManifest(runDir).dirty, true);
  assert.equal(readManifest(runDir).origin, null);
  assert.equal(readAttempts(runDir).length, 1);
  t.mock.method(console, 'log', () => {});
  assert.equal(await main(['report', ...args]), 0);
  const report = readFileSync(join(runDir, 'morning-report.md'), 'utf8');
  assert.match(report, /dirty/);
  assert.match(report, /seeded: unknown/);
  assert.match(report, /No expected verdicts/);
  assert.match(report, /not_reproduced/);
  assert.doesNotMatch(report, /MATCH/);
  writeFileSync(config, JSON.stringify({ ...data, sonarProjectKey: 'other' }));
  await assert.rejects(runShift({ repoDir, runDir, resume: true }), /Target changed/);
});

test('invalid inventories, paths and policies fail closed', t => {
  const { repoDir } = repository(t, false, true);
  const file = 'test/cart.test.js';
  const valid = { tests: [file], allowedEdit: 'test-and-imports' };
  assert.throws(() => repositoryRoot(''));
  assert.throws(() => repositoryRoot(join(repoDir, 'test')));
  for (const bad of [null, [], {}, { ...valid, overrides: true }, { ...valid, allowedEdit: 'any' },
    ...[[], [null], [file, file], ['../cart.test.js'], ['./' + file], [join(repoDir, file)], ['test/missing.test.js'],
      ['src/cart.js'], ['test/*.test.js']].map(tests => ({ ...valid, tests })),
    ...[null, [], {}, { other: 'intermittent' }, { [file]: 'pass' }].map(expected => ({ ...valid, expected })),
    ...[false, '', 'project&x'].map(sonarProjectKey => ({ ...valid, sonarProjectKey }))]) {
    writeFileSync(join(repoDir, 'flakeledger.json'), JSON.stringify(bad));
    assert.throws(() => loadTarget(repoDir), RangeError);
  }
  writeFileSync(join(repoDir, 'flakeledger.json'), '{');
  assert.throws(() => loadTarget(repoDir), /Cannot parse/);
  assert.throws(() => loadTarget(join(repoDir, 'src')), /Missing/);
  assert.equal(cleanOrigin('https://user:password@example.invalid/demo.git?key=hidden'), 'https://example.invalid/demo.git');
  assert.equal(cleanOrigin(repoDir), '[local or private remote]');
});

test('only actual one-level local imports expand the edit set', t => {
  const { repoDir, baseCommit } = repository(t, false, true);
  const file = 'test/imports.test.ts';
  writeFileSync(join(repoDir, file), `import {\n newCart\n} from '../src/cart.js';
    import '../src/catalog.js'; import 'node:test'; import '../../outside.js';
    import '../flakeledger.json' with { type: 'json' };
    // import '../src/delivery.js';
    const label: string = "import '../test/cart.test.js'";`);
  assert.deepEqual(allowedEdits(repoDir, { file, testId: file, baseCommit, hypothesis: 'unknown' }),
    [file, 'src/cart.js', 'src/catalog.js']);
});

test('only literal imports and re-exports grant edits, not lookalikes in comments or strings', t => {
  const { repoDir, baseCommit } = repository(t, false, true);
  const file = 'test/imports.test.js';
  writeFileSync(join(repoDir, file), `/* import('../src/delivery.js') */
    const label = "escaped \\" export * from '../src/delivery.js'";
    const example = \`import '../src/delivery.js'\`;
    obj.import('../src/delivery.js'); import('../src/delivery.js' + suffix);
    import(variable); import.meta.url;
    export * as cart from '../src/cart.js';
    export { item } from '../src/catalog.js';
    import(/* literal */ '../test/cart.test.js');`);
  assert.deepEqual(allowedEdits(repoDir, { file, testId: file, baseCommit, hypothesis: 'unknown' }),
    [file, 'src/cart.js', 'src/catalog.js', 'test/cart.test.js']);
});

test('empty files and failed workers are errors, not observations', async t => {
  const { repoDir } = repository(t, false, true);
  const file = 'test/empty.test.js';
  writeFileSync(join(repoDir, file), 'export {};');
  const results = await runFile({ file, worktree: repoDir, seed: 1, target: true, timeoutMs: 10000 });
  assert.equal(results[0]?.outcome, 'error');
  process.env.FLAKELEDGER_FILE_MODE = '1';
  t.after(() => { delete process.env.FLAKELEDGER_FILE_MODE; });
  for (const [name, failureType] of [[file, 'testCodeFailure'], ['timeout', 'testTimeoutFailure']] as const) {
    const error = Object.assign(new Error('spawn EPERM'), { failureType });
    async function* events() {
      yield { type: 'test:fail', data: { file, name, details: { error } } };
    }
    let output = '';
    for await (const line of reporter(events())) output += line;
    assert.equal(JSON.parse(output).outcome, 'error');
    assert.equal(fileReport(output, 1).outcome, 'error');
  }
});

for (const change of ['head', 'dirty']) test(`Hunter stops before another slice after ${change} changes`, async t => {
  const { repoDir, git, baseCommit } = repository(t, false, true);
  const runDir = join(repoDir, 'results');
  let changed = false;
  await assert.rejects(runShift({ repoDir, runDir, minutes: 1, maxSeed: 2, sliceSeeds: 1, noFix: true,
    async runner(options) {
      if (!changed) {
        changed = true;
        if (change === 'dirty') writeFileSync(join(repoDir, 'new.txt'), 'changed');
        else git('update-ref', 'HEAD', git('commit-tree', git('write-tree'), '-p', baseCommit, '-m', 'next'));
      }
      return runFile(options);
    } }), /Target changed/);
  assert.equal(readLedger(runDir, 'events').at(-1)?.action, 'target_changed');
  assert.equal(readAttempts(runDir).length, 5);
});

test('resume compares effective push URLs even when both displays are private', async t => {
  const { repoDir, git } = repository(t, false, true);
  const runDir = join(repoDir, 'results');
  git('remote', 'add', 'origin', 'fetch-only');
  git('remote', 'set-url', '--push', 'origin', 'first');
  await runShift({ repoDir, runDir, minutes: 1, maxSeed: 1, noFix: true });
  const manifest = readManifest(runDir);
  assert.equal(manifest.origin, '[local or private remote]');
  assert.equal(manifest.originFingerprint, createHash('sha256').update('first').digest('hex'));
  git('remote', 'set-url', '--push', 'origin', 'second');
  await assert.rejects(runShift({ repoDir, runDir, resume: true }), /Remote changed/);
  assert.equal(readLedger(runDir, 'events').at(-1)?.action, 'remote_changed');
});

test('target files aggregate sibling failures but never count broken runs as passes', () => {
  const pass = JSON.stringify({ outcome: 'pass', testLevel: true, message: '' });
  const fail = JSON.stringify({ outcome: 'fail', testLevel: true, message: 'broken' });
  assert.equal(fileReport(JSON.stringify({ outcome: 'pass', testLevel: false, message: '' }), 0).outcome, 'error');
  assert.equal(fileReport(`${pass}\n${fail}`, 1).outcome, 'fail');
  for (const output of ['', pass, '{', '{}', JSON.stringify({ harnessError: true })]) {
    assert.equal(fileReport(output, 1).outcome, 'error');
  }
});

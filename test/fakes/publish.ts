import assert from 'node:assert/strict';
import { appendFileSync, existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { safePath } from '../../src/safe-path.ts';
import { chaosHook } from '../../src/chaos.ts';
import { publish } from '../../src/publisher.ts';

// The parent owns the mkdtempSync directory across crash/restart invocations.
const runDir = safePath(realpathSync(tmpdir()), realpathSync(process.cwd()));
const point = process.argv[2];
const receipt = JSON.parse(readFileSync(safePath(runDir, 'input.json'), 'utf8'));
const remote = safePath(runDir, 'remote');
process.env.FLAKELEDGER_GH = 'node test/fakes/fake-gh.ts';
const url = await publish({ runDir, repoDir: runDir, receipt, publish: true, chaos: chaosHook(point),
  async gitRemote(...args) {
    const ref = `refs/heads/${receipt.change.branch}`;
    if (args[0] === 'ls-remote') {
      assert.deepEqual(args, ['ls-remote', '--heads', 'origin', ref]);
      return existsSync(remote) ? `${readFileSync(remote, 'utf8')}\t${ref}` : '';
    }
    assert.deepEqual(args, ['push', 'origin', `${receipt.change.candidateSha}:${ref}`]);
    appendFileSync(safePath(runDir, 'pushes'), 'push\n');
    writeFileSync(remote, receipt.change.candidateSha, { flag: 'wx' });
    return '';
  } });
assert.equal(url, 'draft/1');

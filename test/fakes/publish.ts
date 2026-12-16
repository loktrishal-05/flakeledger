import assert from 'node:assert/strict';
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chaosHook } from '../../src/chaos.ts';
import { publish } from '../../src/publisher.ts';

const [, , runDir, point] = process.argv;
assert.ok(runDir);
const receipt = JSON.parse(readFileSync(join(runDir, 'input.json'), 'utf8'));
const remote = join(runDir, 'remote');
process.env.FLAKELEDGER_GH = 'node test/fakes/fake-gh.ts';
const url = await publish({ runDir, repoDir: runDir, receipt, publish: true, chaos: chaosHook(point),
  async gitRemote(...args) {
    const ref = `refs/heads/${receipt.change.branch}`;
    if (args[0] === 'ls-remote') {
      assert.deepEqual(args, ['ls-remote', '--heads', 'origin', ref]);
      return existsSync(remote) ? `${readFileSync(remote, 'utf8')}\t${ref}` : '';
    }
    assert.deepEqual(args, ['push', 'origin', `${receipt.change.candidateSha}:${ref}`]);
    appendFileSync(join(runDir, 'pushes'), 'push\n');
    writeFileSync(remote, receipt.change.candidateSha, { flag: 'wx' });
    return '';
  } });
assert.equal(url, 'draft/1');

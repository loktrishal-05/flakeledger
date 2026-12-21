import assert from 'node:assert/strict';
import { safePath } from '../../src/safe-path.ts';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const args = process.argv.slice(2);
const calls = existsSync('calls.json') ? JSON.parse(readFileSync('calls.json', 'utf8')) : [];
calls.push(args);
writeFileSync('calls.json', JSON.stringify(calls));
if (args[1] === 'view' || args[1] === 'edit' || args[0] === 'api') {
  const path = safePath(process.cwd(), 'pr.json');
  const [pr] = JSON.parse(readFileSync(path, 'utf8'));
  if (args[0] === 'api') {
    assert.equal(args[1], `repos/{owner}/{repo}/commits/${pr.headRefOid}/check-runs`);
    console.log(JSON.stringify({ check_runs: [{ name: 'SonarCloud Code Analysis', app: { slug: 'sonarcloud' },
      head_sha: pr.headRefOid, status: 'completed', conclusion: 'success' }] }));
  } else if (args[1] === 'view') {
    assert.equal(args[2], pr.url);
    console.log(JSON.stringify(pr));
  } else {
    assert.equal(args[2], String(pr.number));
    assert.equal(args[3], '--body');
    writeFileSync(path, JSON.stringify([{ ...pr, body: args[4] }]));
  }
  process.exit(0);
}
const branch = args[args.indexOf('--head') + 1]!;
assert.match(branch, /^fix\/[a-zA-Z0-9_-]+$/);
assert.equal(args[0], 'pr');
if (args[1] === 'list') {
  assert.equal(args[args.indexOf('--json') + 1], 'number,url,headRefOid');
  const rows = existsSync('pr.json') ? readFileSync('pr.json', 'utf8') : '[]';
  console.log(rows);
  if (existsSync('delayed-head')) {
    const [pr] = JSON.parse(rows);
    writeFileSync('pr.json', JSON.stringify([{ ...pr, headRefOid: readFileSync('remote', 'utf8') }]));
  }
} else {
  assert.equal(args[1], 'create');
  assert.ok(args.includes('--draft'));
  if (existsSync('fail-create')) process.exit(1);
  const headRefOid = existsSync('wrong-head') ? 'wrong' : readFileSync('remote', 'utf8');
  const url = 'draft/1';
  writeFileSync('pr.json', JSON.stringify([{ number: 1, url, headRefOid }]), { flag: 'wx' });
  if (existsSync('lose-response')) process.exitCode = 1;
  else console.log(url);
}

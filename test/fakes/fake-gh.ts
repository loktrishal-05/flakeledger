import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const args = process.argv.slice(2);
const calls = existsSync('calls.json') ? JSON.parse(readFileSync('calls.json', 'utf8')) : [];
calls.push(args);
writeFileSync('calls.json', JSON.stringify(calls));
const branch = args[args.indexOf('--head') + 1]!;
assert.match(branch, /^fix\/[a-zA-Z0-9_-]+$/);
assert.equal(args[0], 'pr');
if (args[1] === 'list') {
  assert.equal(args[args.indexOf('--json') + 1], 'number,url,headRefOid');
  console.log(existsSync('pr.json') ? readFileSync('pr.json', 'utf8') : '[]');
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

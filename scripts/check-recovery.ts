import { join } from 'node:path';
import { loadLines, verifyChain } from '../src/ledger.ts';
import { readManifest } from '../src/run-data.ts';

const dir = process.argv[2]!;
function check(name: string) {
  const { records, droppedTail } = loadLines(join(dir, `${name}.jsonl`));
  const valid = records.length > 0 && !droppedTail && verifyChain(records).ok;
  console.log(`${name} hash chain: ${valid ? 'OK' : 'FAILED'} (${records.length} records)`);
  if (!valid) process.exitCode = 1;
  return records;
}

const attempts = check('attempts');
const events = check('events');
const missing = new Set(attempts.map(row => row.runKey));
const duplicates = attempts.length - missing.size;
const done = new Set<string>();
for (const event of events) {
  if (event.action !== 'attempt_done') continue;
  const key = event.runKey;
  if (typeof key !== 'string' || !missing.delete(key)) {
    console.error(typeof key === 'string' && done.has(key) ? 'Duplicate attempt_done' : 'Orphan attempt_done');
    process.exitCode = 1;
  } else {
    done.add(key);
  }
}
if (missing.size) {
  console.error(`Missing attempt_done: ${missing.size}`);
  process.exitCode = 1;
}
console.log(`Duplicate runKeys: ${duplicates}`);
const recovery = events.find(row => row.action === 'recovery');
console.log(`Completed before restart: ${recovery?.completedRunKeys}; restart to first attempt: ${recovery?.restartToFirstAttemptMs} ms`);
if (duplicates || attempts.length !== 4 * readManifest(dir).expectedVerdicts.length ||
    recovery?.completedRunKeys !== 5 || events.at(-1)?.action !== 'shift_finished') process.exitCode = 1;

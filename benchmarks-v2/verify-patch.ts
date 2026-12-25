// Runs a given patch through the real Verifier against a recorded hunt. No model is involved.
// node benchmarks-v2/verify-patch.ts <run-dir> <repository> <patch> <result.json>
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { classify } from '../src/classify.ts';
import { readAttempts, readManifest, writeRunJson } from '../src/run-data.ts';
import { verify } from '../src/verifier.ts';

const [runDir, repo, patch, out] = process.argv.slice(2).map(path => resolve(path));
if (!out) throw new Error('Usage: verify-patch.ts <run-dir> <repository> <patch> <result.json>');
const manifest = readManifest(runDir!);
const rows = readAttempts(runDir!);
const flaky = classify(rows).find(row => row.fail && row.pass);
if (!flaky) throw new Error('The recorded hunt has no intermittent test');
const seeds = (outcome: string) => rows.filter(row => row.testId === flaky.testId && row.outcome === outcome).map(row => row.seed);
const diff = readFileSync(patch!, 'utf8');
const started = new Date().toISOString();
const result = await verify({ repoDir: repo!, fixAttempt: { attempt: 1, diff, diffHash: createHash('sha256').update(diff).digest('hex') },
  task: { testId: flaky.testId, file: flaky.testId.split('#')[0]!, baseCommit: manifest.commit, hypothesis: 'unknown',
    framework: manifest.framework, timeoutMs: manifest.config.timeoutMs },
  seeds: { failingSeeds: seeds('fail'), passingSeeds: seeds('pass') } });
writeRunJson(out, { started, finished: new Date().toISOString(), testId: flaky.testId, hunt: { pass: flaky.pass, fail: flaky.fail }, diff, ...result });
const { base, replay, assurance } = result.evidence;
console.log(result.verdict, JSON.stringify({ base: base.map(r => r.outcome[0]).join(''), replay: replay.map(r => r.outcome[0]).join(''), assurance,
  guards: 'change' in result ? result.change?.guards : undefined, tail: [...base, ...replay].findLast(r => r.outcome !== 'pass')?.outputTail.slice(0, 200) }));

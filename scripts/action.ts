// Entry point of action.yml: hunt, audit, then write the job summary. It never launches Tirion or publishes a PR.
import { spawnSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { classify } from '../src/classify.ts';
import { readAttempts } from '../src/run-data.ts';

const root = join(import.meta.dirname, '..');
const { GITHUB_WORKSPACE = '.', GITHUB_RUN_ID = 'local', GITHUB_RUN_ATTEMPT = '1', GITHUB_OUTPUT, GITHUB_STEP_SUMMARY,
  FLAKELEDGER_ACTION_PATH = '.', FLAKELEDGER_ACTION_MINUTES = '20', FLAKELEDGER_ACTION_MAX_SEED = '40', FLAKELEDGER_ACTION_FAIL } = process.env;
const name = `runs/demo-local-action-${GITHUB_RUN_ID}-${GITHUB_RUN_ATTEMPT}`, dir = join(root, name);
const cli = (...args: string[]) => spawnSync(process.execPath, ['bin/flakeledger.ts', ...args], { cwd: root, stdio: 'inherit' }).status ?? 1;

const hunted = cli('run', '--run-dir', name, '--repo', resolve(GITHUB_WORKSPACE, FLAKELEDGER_ACTION_PATH),
  '--minutes', FLAKELEDGER_ACTION_MINUTES, '--max-seed', FLAKELEDGER_ACTION_MAX_SEED, '--no-fix', '--no-publish');
if (hunted) process.exit(hunted);
const audited = cli('verify-run', '--run-dir', name);
if (audited) process.exit(audited);

const flaky = classify(readAttempts(dir)).filter(({ verdict }) => verdict === 'intermittent').length;
if (GITHUB_OUTPUT) appendFileSync(GITHUB_OUTPUT, `flaky=${flaky}\nrun-dir=${dir}\n`);
if (GITHUB_STEP_SUMMARY) appendFileSync(GITHUB_STEP_SUMMARY, readFileSync(join(dir, 'morning-report.md')));
console.log(`${flaky} flaky test file(s) found`);
if (flaky && FLAKELEDGER_ACTION_FAIL === 'true') process.exitCode = 1;

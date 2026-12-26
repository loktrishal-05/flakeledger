import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import type { AttemptResult } from './runner.ts';

export const frameworks = ['node', 'vitest', 'jest', 'pytest'] as const;
export type Framework = typeof frameworks[number];
type Report = Pick<AttemptResult, 'order' | 'outcome' | 'outputTail'>;

/** What the seed can reach by itself. Shown in reports so repetition is never sold as seeded coverage. */
export const seedReach: Record<Framework, string> = {
  node: 'FLAKE_SEED only; tests that ignore it are plain repetitions',
  vitest: 'FLAKE_SEED and the test shuffle order',
  jest: 'FLAKE_SEED and --seed (tests that call jest.getSeed()); order is not shuffled',
  pytest: 'FLAKE_SEED and PYTHONHASHSEED (set and str-hash order)',
};

const entry = { vitest: 'node_modules/vitest/vitest.mjs', jest: 'node_modules/jest/bin/jest.js' } as const;

// Scratch worktrees sit below the target repository and share its installed dependencies.
function installed(from: string, path: string) {
  for (let dir = resolve(from); ; dir = dirname(dir)) {
    if (existsSync(join(dir, path))) return join(dir, path);
    if (dir === dirname(dir)) throw new Error(`${path.split('/')[1]} is not installed in the target repository`);
  }
}

// Turning off pytest-rerunfailures also removes its marker and options. A project with strict markers, or with --reruns in
// its settings, would then not load at all, so this plugin accepts them and ignores them.
export const retriesOff = 'flakeledger_retries_off';
export const retriesOffPlugin = `def pytest_addoption(parser):
    group = parser.getgroup("flakeledger")
    for name in ("--reruns", "--reruns-delay", "--force-reruns", "--only-rerun", "--rerun-except"):
        group.addoption(name, action="append", help="ignored: FlakeLedger turns retries off")
    group.addoption("--fail-on-flaky", action="store_true", help="ignored: FlakeLedger turns retries off")
    for name in ("reruns", "reruns_delay"):
        parser.addini(name, "ignored: FlakeLedger turns retries off")


def pytest_configure(config):
    config.addinivalue_line("markers", "flaky: FlakeLedger turns retries off")
`;

export function frameworkCommand(framework: Exclude<Framework, 'node'>, options: { cwd: string; file: string; seed: number; report: string }) {
  const { cwd, file, report } = options;
  // Runners accept 32-bit seeds; PYTHONHASHSEED must be unsigned.
  const seed = options.seed >>> 0;
  if (framework === 'pytest') {
    return { command: 'python', args: ['-m', 'pytest', file, '-q', '-p', 'no:cacheprovider', '-p', 'no:rerunfailures', '-p', retriesOff, `--junitxml=${report}`],
      env: { PYTHONHASHSEED: String(seed), PYTHONDONTWRITEBYTECODE: '1', PYTHONPATH: dirname(report) } };
  }
  const script = installed(cwd, entry[framework]);
  // Configured retries would hide the very failures being hunted.
  const args = framework === 'vitest'
    ? [script, 'run', file, '--retry=0', '--reporter=json', `--outputFile=${report}`, '--sequence.shuffle.tests', `--sequence.seed=${seed}`]
    : [script, '--runTestsByPath', file, '--json', `--outputFile=${report}`, `--seed=${seed & 0x7fffffff}`, '--ci', '--coverage=false', '--cacheDirectory', `${report}.cache`];
  return { command: process.execPath, args, env: { CI: '1' } };
}

const error = (outputTail: string): Report => ({ order: null, outcome: 'error', outputTail });

function verdict(ran: number, failure: string | undefined, code: number | null, failCode = 1): Report {
  if (!ran) return error('No test in the file completed');
  // The report and the exit status must agree before either is believed.
  if (code !== (failure === undefined ? 0 : failCode)) return error(`Unexpected test process exit: ${code}`);
  return { order: 0, outcome: failure === undefined ? 'pass' : 'fail', outputTail: failure ?? '' };
}

function jestReport(text: string, code: number | null) {
  const { testResults } = JSON.parse(text);
  // None usually means the runner's worker never started, for example on an overloaded machine.
  if (!Array.isArray(testResults) || testResults.length !== 1) return error(`Expected results for exactly one test file, got ${testResults?.length ?? 'none'}`);
  const [file] = testResults;
  const tests: { status: string; fullName?: string; failureMessages?: string[] }[] = file.assertionResults;
  const ran = tests.filter(t => t.status === 'passed' || t.status === 'failed');
  const failed = ran.find(t => t.status === 'failed');
  // The file failed outside any test: a syntax error, a missing import or a broken hook.
  if (file.status === 'failed' && !failed) return error(String(file.message || 'Test file failed to load'));
  return verdict(ran.length, failed && `${failed.fullName}: ${failed.failureMessages?.join('\n') ?? ''}`, code);
}

const entities: Record<string, string> = { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&', '#10': '\n', '#13': '\r', '#9': '\t' };
const unescape = (text: string) => text.replace(/&(#?\w+);/g, (all, name: string) => entities[name] ?? all);

function junitReport(text: string, code: number | null) {
  const suite = /<testsuite\b[^>]*>/.exec(text)?.[0];
  const count = (name: string) => Number(new RegExp(`\\b${name}="(\\d+)"`).exec(suite ?? '')?.[1] ?? Number.NaN);
  const [tests, failures, errors, skipped] = ['tests', 'failures', 'errors', 'skipped'].map(count) as [number, number, number, number];
  if (![tests, failures, errors, skipped].every(Number.isSafeInteger)) return error('Invalid pytest report');
  if (errors) {
    // The message is often only "collection failure"; the cause is at the end of the element's text.
    const [, message = 'pytest collection or fixture error', cause = ''] = /<error\b[^>]*message="([^"]*)"[^>]*>([^<]*)/.exec(text) ?? [];
    return error(unescape(`${message}\n${cause.trim().slice(-1500)}`).trim());
  }
  const failure = /<failure\b[^>]*message="([^"]*)"/.exec(text)?.[1];
  if (failures && failure === undefined) return error('Invalid pytest report');
  return verdict(tests - skipped, failures ? unescape(failure!) : undefined, code);
}

export function frameworkReport(framework: Exclude<Framework, 'node'>, text: string, code: number | null): Report {
  try {
    return framework === 'pytest' ? junitReport(text, code) : jestReport(text, code);
  } catch {
    return error(`Invalid ${framework} report`);
  }
}

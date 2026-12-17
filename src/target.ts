import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { scrub } from './ledger.ts';
import { safePath } from './safe-path.ts';

export function repositoryRoot(input: string) {
  if (!input.trim() || /[\x00-\x1f]/.test(input)) throw new RangeError('Invalid --repo');
  const root = realpathSync(resolve(input));
  if (!statSync(root).isDirectory() || !existsSync(safePath(root, '.git'))) {
    throw new RangeError('--repo must name a Git working tree root');
  }
  return root;
}

export function cleanOrigin(raw: string): string {
  const value = raw.trim();
  if (/^(?:git@)?[\w.-]+:[\w.-]+\//.test(value)) return scrub(value.split(/[?#]/)[0]!);
  if (!value.includes('://')) return '[local or private remote]';
  try {
    const url = new URL(value);
    if (['https:', 'http:', 'ssh:', 'git:'].includes(url.protocol)) {
      return scrub(`${url.protocol}//${url.host}${url.pathname}`);
    }
  } catch {
    // Never persist unparsed credentials or a local filesystem path.
  }
  return '[local or private remote]';
}

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

export function testPath(root: string, file: unknown) {
  if (typeof file !== 'string' || isAbsolute(file) || file !== file.trim() ||
      /[\x00-\x1f\\:#*?\[\]{}|<>]/.test(file) || !/\.test\.(ts|m?js)$/.test(file) ||
      file.split('/').some(part => !part || part === '.' || part === '.git' || part === '.flakeledger') ||
      !statSync(safePath(root, file), { throwIfNoEntry: false })?.isFile()) {
    throw new RangeError('Invalid test path in flakeledger.json');
  }
  return file;
}

export function loadTarget(root: string) {
  const path = safePath(root, 'flakeledger.json');
  if (!statSync(path, { throwIfNoEntry: false })?.isFile()) throw new RangeError('Missing flakeledger.json');
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    throw new RangeError('Cannot parse flakeledger.json');
  }
  const fields = ['tests', 'expected', 'allowedEdit', 'sonarProjectKey'];
  if (!object(data) || Object.keys(data).some(key => !fields.includes(key)) ||
      data.allowedEdit !== 'test-and-imports' || !Array.isArray(data.tests) || !data.tests.length) {
    throw new RangeError('Invalid flakeledger.json inventory or edit policy');
  }
  const { expected, sonarProjectKey } = data;
  const tests = data.tests.map(file => testPath(root, file));
  const unique = new Set(tests.map(file => process.platform === 'win32' ? file.toLowerCase() : file));
  if (unique.size !== tests.length) throw new RangeError('Duplicate test in flakeledger.json');
  if (sonarProjectKey !== undefined && (typeof sonarProjectKey !== 'string' || !/^[\w.:-]+$/.test(sonarProjectKey))) {
    throw new RangeError('Invalid sonarProjectKey');
  }
  if (expected !== undefined && (!object(expected) || Object.keys(expected).length !== tests.length)) {
    throw new RangeError('Expected one verdict per test');
  }
  const entries = tests.map(testId => {
    if (!expected) return { testId };
    const verdict = expected[testId];
    if (verdict !== 'intermittent' && verdict !== 'consistently_failing' && verdict !== 'not_reproduced') {
      throw new RangeError('Invalid expected verdict');
    }
    return { testId, expectedVerdict: verdict } as const;
  });
  return { entries, sonarProjectKey };
}

import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { resolveExecutable } from './exec-path.ts';
import { safeChildEnv } from './security/env.ts';

interface Timeout { value: number | null; text: string }
interface Measured {
  tests: Record<string, number>; helpers: number; guarded: Record<string, number>; cases: number; disabled: number; retry: number;
  hooks: number; wrappers: number; tolerances: string[]; timeouts: Timeout[]; suppressions: number;
  imports: { level: number; module: string | null; names: string[] }[];
}
type Reject = (rule: string, detail: string) => void;

/** Python's own parser reads the source, isolated from the target's modules and environment. Nothing in it is executed. */
function measure(sources: string[]): (Measured | { error: string })[] {
  const { status, stdout } = spawnSync(resolveExecutable('python'), ['-I', join(import.meta.dirname, 'python-measure.py')],
    { input: JSON.stringify(sources), encoding: 'utf8', env: safeChildEnv(), timeout: 20_000, maxBuffer: 16 * 1024 * 1024, windowsHide: true });
  if (status !== 0) throw new Error('Python could not measure the patch');
  return JSON.parse(stdout);
}

const sum = (counts: Record<string, number>) => Object.values(counts).reduce((total, n) => total + n, 0);

export function pythonInventory(source: string) {
  const [row] = measure([source]);
  if ('error' in row!) return { tests: 0, assertions: 0 };
  return { tests: Object.keys(row!.tests).length, assertions: sum(row!.tests) + row!.helpers };
}

function checkTimeouts(before: Timeout[], after: Timeout[], limit: number | undefined, reject: Reject) {
  for (const [index, { value, text }] of after.entries()) {
    const old = before[index];
    if (old?.text === text) continue;
    if (value === null || old?.value === null) reject('timeout-unresolved', 'Cannot resolve timeout to a number');
    else if (value > (limit ?? old?.value ?? -1)) reject('timeout', 'Timeout added or increased beyond policy');
  }
}

export function checkPython(before: string, after: string, isTest: boolean, maxTimeoutMs: number | undefined, reject: Reject) {
  let rows: ReturnType<typeof measure>;
  try {
    rows = measure([before, after]);
  } catch {
    reject('unreadable', 'Python is unavailable, so the patch cannot be checked');
    return;
  }
  const [old, next] = rows as [Measured, Measured];
  if ('error' in old || 'error' in next) {
    reject('unreadable', 'Python cannot parse the file');
    return;
  }
  const grew = (rule: string, key: 'disabled' | 'retry' | 'hooks' | 'wrappers' | 'suppressions', detail: string) => {
    if (next[key] > old[key]) reject(rule, detail);
  };
  grew('skip', 'disabled', 'Skipped, expected-to-fail or uncollected test');
  grew('retry', 'retry', 'Retry or test rerun');
  grew('retry', 'wrappers', 'New decorator around a test');
  grew('preload', 'hooks', 'pytest hook or dynamic name lookup');
  grew('suppression', 'suppressions', 'Analysis suppression');
  for (const [kind, count] of Object.entries(next.guarded)) {
    if (count > old.guarded[kind]!) reject('retry', `More assertions are ${kind}`);
  }
  const kept = [...old.tolerances];
  for (const call of next.tolerances) {
    const index = kept.indexOf(call);
    if (index < 0) reject('tolerance', 'Approximate comparison added or changed');
    else kept.splice(index, 1);
  }
  if (!isTest) return;
  checkTimeouts(old.timeouts, next.timeouts, maxTimeoutMs, reject);
  const drop = (name: string, from: number, to: number) => {
    if (to < from) reject('inventory', `${name} dropped from ${from} to ${to}`);
  };
  drop('tests', Object.keys(old.tests).length, Object.keys(next.tests).length);
  drop('test assertions', sum(old.tests), sum(next.tests));
  drop('helper assertions', old.helpers, next.helpers);
  drop('parametrized cases', old.cases, next.cases);
  for (const [name, count] of Object.entries(old.tests)) {
    if (Object.hasOwn(next.tests, name)) drop(`assertions in ${name}`, count, next.tests[name]!);
  }
}

/** Repository-relative files an import could mean, most specific first. The caller keeps those that exist. */
export function pythonImports(file: string, source: string) {
  const [row] = measure([source]);
  if ('error' in row!) return [];
  const folder = file.split('/').slice(0, -1);
  return row!.imports.flatMap(({ level, module, names }) => {
    const path = module?.split('.') ?? [];
    const roots = level ? [folder.slice(0, folder.length - level + 1)] : [folder, [], ['src']];
    const modules = module === null && !level ? names.map(name => name.split('.')) : [path, ...names.map(name => [...path, name])];
    return level > folder.length + 1 ? [] : roots.flatMap(root => modules.filter(parts => parts.length).flatMap(parts =>
      [`${[...root, ...parts].join('/')}.py`, `${[...root, ...parts].join('/')}/__init__.py`]));
  });
}

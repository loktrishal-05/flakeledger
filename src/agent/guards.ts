import { lstat } from 'node:fs/promises';
import { basename, posix } from 'node:path';
import { checkPatch, protectedPath } from '../guards.ts';
import { isRecord, type FlakeConfig } from '../config/schema.ts';
import { isSensitivePath } from './sensitive.ts';
import type { ToolContext } from './tools/types.ts';
import { checkedRead, isBinary, listProjectFiles, relativeLabel, resolveInside } from './tools/util.ts';
import { change } from './tools/write.ts';
import { unifiedDiff } from './tools/diff.ts';

type Edit = { before?: string; after?: string };
type Snapshot = Map<string, string | null>;
const dependencyFields = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'];

function dependencies(source?: string) {
  const names = new Set<string>();
  try {
    const pkg: unknown = JSON.parse(source ?? '{}');
    if (isRecord(pkg)) for (const field of dependencyFields) {
      if (isRecord(pkg[field])) for (const key of Object.keys(pkg[field])) names.add(key);
    }
  } catch { /* Invalid manifests are handled by the existing admission checks. */ }
  return names;
}

// Capture only around tools that can make changes without structured edit records.
export async function captureScope(ctx: ToolContext): Promise<Snapshot> {
  const result: Snapshot = new Map();
  let bytes = 0;
  for (const path of await listProjectFiles(ctx.cwd, ctx.signal)) {
    if (isSensitivePath(path, ctx.cwd, false)) continue;
    let abs: string;
    try { abs = resolveInside(ctx.cwd, path); } catch { result.set(path, null); continue; }
    const info = await lstat(abs).catch(error => {
      if (error.code === 'ENOENT') return undefined;
      throw error;
    });
    if (!info) continue;
    if (!info.isFile() || info.nlink > 1 || info.size > 5 * 1024 * 1024 || relativeLabel(ctx.cwd, abs) !== path) {
      result.set(path, null);
      continue;
    }
    bytes += info.size;
    if (bytes > 32 * 1024 * 1024) throw new Error('Scope capture exceeds memory budget');
    const data = await checkedRead(ctx, abs);
    result.set(path, isBinary(data) ? null : data.toString('utf8'));
  }
  return result;
}

export class ScopeGuard {
  #edits = new Map<string, Edit>();

  record(path: string, before?: string, after?: string) {
    const prior = this.#edits.get(path);
    this.#edits.set(path, { before: prior ? prior.before : before, after });
  }

  recordSnapshots(before: Snapshot, after: Snapshot) {
    const changes = [];
    for (const path of new Set([...before.keys(), ...after.keys()])) {
      const old = before.get(path), next = after.get(path);
      if (old === next || old === null || next === null) continue;
      this.record(path, old, next);
      changes.push(change(path, old, next));
    }
    return changes;
  }

  diff() {
    const patches: string[] = [];
    for (const [path, { before, after }] of this.#edits) {
      if (before === after) continue;
      let patch = unifiedDiff(path, before ?? '', after ?? '');
      if (before === undefined) patch = patch.replace(`--- a/${path}`, '--- /dev/null');
      if (after === undefined) patch = patch.replace(`+++ b/${path}`, '+++ /dev/null');
      patches.push(patch || `${path}: empty file ${before === undefined ? 'added' : 'deleted'}`);
    }
    return patches.join('\n');
  }

  assess(config: FlakeConfig['lean'] = {}, scope: string[] = []) {
    const stats = { created: 0, additions: 0, deletions: 0, newDependencies: 0, outside: 0, protectedFiles: 0, weakenedTests: 0 };
    for (const [path, { before, after }] of this.#edits) {
      if (before === after) continue;
      const edit = change(path, before, after);
      stats.created += Number(edit.kind === 'added');
      stats.additions += edit.additions;
      stats.deletions += edit.deletions;
      stats.newDependencies += addedDependencies(path, before, after);
      stats.outside += Number(outsideScope(path, scope));
      stats.protectedFiles += Number(protectedPath(path));
      stats.weakenedTests += Number(testGuardFinding(path, before, after));
    }
    const { created, additions, deletions, newDependencies, outside, protectedFiles, weakenedTests } = stats;
    const concerns = [
      [newDependencies > (config.maxNewDependencies ?? 0), `${newDependencies} new dependencies`],
      [created > (config.maxNewFiles ?? 5), `${created} new files`],
      [additions > (config.maxAdditions ?? 200) && additions > deletions * (config.maxAdditionRatio ?? 4), `${additions} additions vs ${deletions} removals`],
      [outside > (config.maxOutsideFiles ?? 2), `${outside} files outside attached task areas`],
      [protectedFiles > 0, `${protectedFiles} protected paths changed`],
      [weakenedTests > 0, `${weakenedTests} files with test guard findings`],
    ].filter(([exceeded]) => exceeded).map(([, detail]) => detail);
    return concerns.length ? `Lean change warning (${created} new files, +${additions}/-${deletions}): ${concerns.join(', ')}. Justify the scope or reduce unnecessary changes. Preserve required behavior and tests.` : undefined;
  }
}

function addedDependencies(path: string, before?: string, after?: string) {
  if (basename(path) !== 'package.json') return 0;
  const old = dependencies(before);
  return [...dependencies(after)].filter(name => !old.has(name)).length;
}

function outsideScope(path: string, areas: string[]) {
  return areas.length > 0 && !areas.some(file => {
    const dir = posix.dirname(file);
    return file === path || (dir !== '.' && path.startsWith(dir + '/'));
  });
}

function testGuardFinding(path: string, before?: string, after?: string) {
  if (!path.split('/').some(part => part === 'test' || part === 'tests') && !path.includes('.test.') && !path.includes('.spec.')) return false;
  let diff = unifiedDiff(path, before ?? '', after ?? '');
  if (before === undefined) diff = diff.replace(`--- a/${path}`, '--- /dev/null');
  if (after === undefined) diff = diff.replace(`+++ b/${path}`, '+++ /dev/null');
  const baseFiles = before === undefined ? {} : { [path]: before };
  const candidateFiles = after === undefined ? {} : { [path]: after };
  return !checkPatch({ diff, baseFiles, candidateFiles, policy: { maxChangedLines: Infinity } }).ok;
}

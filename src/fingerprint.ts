import { createHash } from 'node:crypto';
import { stripVTControlCharacters } from 'node:util';

/** Removes what changes between two occurrences of the same failure: paths, positions, ids and measurements. */
export function normalizeFailure(output: string) {
  return stripVTControlCharacters(output)
    .replaceAll('\\', '/')
    .split('\n').filter(line => !/^\s*(?:at |❯ )/.test(line)).join('\n')
    .replace(/(?:file:\/\/)?(?:[A-Za-z]:|~)?(?:\/[\w.@~ -]+)+\.[cm]?[jt]sx?(?::\d+)*/g, '<file>')
    .replace(/\b[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\b/gi, '<id>')
    .replace(/\b(?=[0-9a-f]*\d)[0-9a-f]{7,64}\b/gi, '<hex>')
    .replace(/\d+(?:\.\d+)?/g, '<n>')
    .replace(/\s+/g, ' ').trim().slice(0, 500);
}

/** Stable short id for "the same failure of the same test" across seeds, runs and commits.
 *  The origin separates two projects that use the same test path. */
export function fingerprint(testId: string, output: string, origin?: unknown) {
  return createHash('sha256').update(JSON.stringify([origin ?? '', testId, normalizeFailure(output)])).digest('hex').slice(0, 12);
}

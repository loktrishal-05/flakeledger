import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { git } from './fixer.ts';
import { appendLine } from './ledger.ts';
import { readManifest } from './run-data.ts';
import { safePath } from './safe-path.ts';
import { cleanOrigin } from './target.ts';

export class RemoteChanged extends Error {}

export async function pushOrigin(repoDir: string) {
  const raw = await git(repoDir, 'remote', 'get-url', '--push', 'origin').catch(() => '');
  // Strip Git's output whitespace, not credentials or local path components:
  // distinct destinations can have identical redacted display names.
  const url = raw.trim();
  return {
    origin: url ? cleanOrigin(url) : null,
    originFingerprint: url ? createHash('sha256').update(url).digest('hex') : null,
  };
}

export function checkOrigin(runDir: string, runId: string, expected: string | null | undefined, actual: string | null) {
  if (expected === actual) return;
  appendLine(safePath(runDir, 'events.jsonl'), {
    ts: new Date().toISOString(), runId, role: 'publisher', action: 'remote_changed',
  });
  throw new RemoteChanged('Remote changed; start a new run directory');
}

export function remoteGuard(repoDir: string, runDir?: string) {
  // Standalone probes and receipt-only operations have no shift manifest.
  const manifest = runDir && existsSync(safePath(runDir, 'manifest.json')) ? readManifest(runDir) : undefined;
  return async () => {
    if (!runDir || !manifest || (!manifest.target && manifest.originFingerprint === undefined)) return;
    const current = await pushOrigin(repoDir);
    checkOrigin(runDir, manifest.runId, manifest.originFingerprint, current.originFingerprint);
  };
}

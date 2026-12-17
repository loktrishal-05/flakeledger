import { safePath } from './safe-path.ts';
import { appendLine, recoverLedger } from './ledger.ts';

type Kind = 'push' | 'pr';

// The shift owns the run lock across lookup, operation and durable completion.
export function effects(runDir: string, afterIntent?: (kind: Kind) => void) {
  const path = safePath(runDir, 'effects.jsonl');
  return async function withEffect(key: string, kind: Kind, doIt: () => Promise<string>,
      findExisting: () => Promise<string | undefined>): Promise<string> {
    const history = recoverLedger(path).records.filter(e => e.effectKey === key && e.kind === kind);
    const done = history.find(e => e.phase === 'DONE' || e.phase === 'RECONCILED');
    if (done) return String(done.externalId);
    function record(phase: string, externalId?: string) {
      appendLine(path, { effectKey: key, kind, ts: new Date().toISOString(), phase, externalId });
    }
    const pending = history.some(e => e.phase === 'INTENT');
    if (pending) {
      const found = await findExisting();
      if (found) {
        record('RECONCILED', found);
        return found;
      }
    }
    record('INTENT');
    afterIntent?.(kind);
    const externalId = await doIt();
    record('DONE', externalId);
    // A pre-effect kill leaves an older intent. Close it only against observed remote state.
    if (pending && await findExisting() === externalId) record('RECONCILED', externalId);
    return externalId;
  };
}

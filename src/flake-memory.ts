import { FileMemoryStore } from '@future-agi/omega-memory';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { latestReceipt, type Receipt } from './receipt.ts';
import { scrub } from './ledger.ts';
import { safePath } from './safe-path.ts';

const rules = [
  ['clock', /\b(clock|date|timezone|utc|midnight|now|setSystemTime|getTime|expiry|expires)\b/i],
  ['random', /\b(random|randomness|randomize|shuffl(?:e|ed)|rng|seed(?:ed)?|uuid)\b/i],
  ['order', /\b(order|ordering|sort(?:ed)?|reverse|shared|reset|beforeEach|afterEach|localeCompare)\b/i],
  ['timing', /\b(timing|race|timer|sleep|delay|timeout|setTimeout|waitFor|await|async|promise)\b/i],
] as const;

function changes(diff: string) {
  return diff.split(/\r?\n/).filter(line => /^[+-]/.test(line) && !/^(\+\+\+|---) /.test(line));
}

export function classifyCause(testId: string, diff = '') {
  for (const text of [testId, changes(diff).join('\n')]) {
    const words = text.replaceAll('_', ' ');
    const match = rules.find(([, regex]) => regex.test(words));
    if (match) return match[0];
  }
  return 'other';
}

// Describe the two sides using only known operations, never identifiers, literals or comments.
function summarize(diff: string) {
  const lines = changes(diff);
  function side(prefix: string) {
    const selected = lines.filter(line => line.startsWith(prefix));
    const terms = new Set(selected.join('\n').match(/\b(?:await|Promise|setTimeout|sleep|waitFor|sort|localeCompare|reverse|clear|reset|beforeEach|afterEach|random|seed|shuffled?|Date|now|getTime|UTC|setSystemTime|filter|map|slice|return)\b/g));
    return `${selected.length} lines${terms.size ? ` (${[...terms].slice(0, 8).join(', ')})` : ''}`;
  }
  return scrub(`Removed ${side('-')}; added ${side('+')}`).slice(0, 300);
}

function store(dir: string) {
  return new FileMemoryStore(safePath(dir, 'patterns.json'));
}

interface Evidence {
  receiptId: string;
  testId: string;
  verdict: string;
  diffHash: unknown;
  gate?: unknown;
  runKey?: string;
}

// Store only a fingerprint of the run path so retries cannot recall their own shift.
const runKey = (path: string) => createHash('sha256').update(resolve(path)).digest('hex');

export async function rememberReceipt(dir: string, runDir: string, repoDir: string, receipt: Receipt, verdict: string) {
  // Publication status isn't the replay verdict. Check the durable receipt before reading the candidate.
  const row = latestReceipt(runDir, receipt);
  const hash = receipt.change.diffHash;
  if (!row || typeof hash !== 'string' || !/^[a-f0-9]{64}$/.test(hash) ||
      (row.change as Receipt['change']).diffHash !== hash) return;
  const diff = readFileSync(safePath(repoDir, `.flakeledger/candidates/${hash}.patch`), 'utf8');
  await remember(dir, { receiptId: receipt.receiptId, testId: receipt.test.id, verdict, diffHash: hash,
    gate: (row.sonar as Receipt['sonar']).gate, runKey: runKey(runDir) }, diff);
}

export async function remember(dir: string, evidence: Evidence, diff: string) {
  const { receiptId, testId, verdict, diffHash, gate } = evidence;
  if (verdict !== 'REPLAY_OK' || !/^[a-f0-9]{64}$/.test(receiptId) || !changes(diff).length ||
      createHash('sha256').update(diff).digest('hex') !== diffHash) return;
  const lookup = classifyCause(testId);
  const cause = lookup === 'other' ? classifyCause('', diff) : lookup;
  const tags = cause === lookup ? [cause, receiptId] : [cause, lookup, receiptId];
  const metadata = { cause, receiptId, testId: scrub(testId), ...(evidence.runKey ? { runKey: evidence.runKey } : {}),
    ...(gate === 'pass' || gate === 'fail' ? { gate } : {}) };
  mkdirSync(dir, { recursive: true });
  const db = store(dir);
  const [prior] = await db.search({ scopes: ['global'], tags: [receiptId], text: cause, limit: 1 });
  if (prior) {
    if (metadata.gate && !prior.record.metadata?.gate) await db.update(prior.record.id, { metadata });
    return;
  }
  await db.put({ scope: 'global', tags, importance: 1, content: `${cause}: ${summarize(diff)}`.slice(0, 300), metadata });
}

export async function recall(dir: string, testId: string, runDir?: string) {
  try {
    const cause = classifyCause(testId);
    const current = runDir && runKey(runDir);
    // ponytail: More than 100 same-class records from this run can hide older ones.
    // Filter runKey inside the search or page through results if this becomes a problem.
    const hits = await store(dir).search({ scopes: ['global'], tags: [cause], text: cause, limit: 100 });
    return hits.flatMap(({ record }) => {
      if (current && record.metadata?.runKey === current) return [];
      const receiptId = record.metadata?.receiptId;
      const fallback = cause === 'other' && record.tags.includes('other');
      if ((!fallback && record.metadata?.cause !== cause) || typeof receiptId !== 'string' || !/^[a-f0-9]{64}$/.test(receiptId)) return [];
      return [{ id: record.id, receiptId, summary: scrub(record.content).slice(0, 300) }];
    }).slice(0, 3);
  } catch {
    console.warn('Flake memory unavailable; continuing without patterns.');
    return [];
  }
}

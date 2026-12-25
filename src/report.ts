import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { renderDashboard } from './dashboard.ts';
import { safePath } from './safe-path.ts';
import { budgetTotals } from './budget.ts';
import { classify } from './classify.ts';
import { seedReach } from './frameworks.ts';
import { scrub, type LedgerRecord } from './ledger.ts';
import type { Verified } from './verifier.ts';
import { ist, readAttempts, readLedger, readManifest } from './run-data.ts';

// Accept only recommendations, not free-form assertions about results.
export function isReporterNote(text: unknown): text is string {
  return typeof text === 'string' && text.length <= 240 &&
    /^(?:Echo: )?(?:Please )?(?:review|inspect|check|consult|see|compare) (?:the )?(?:ledger|verdicts|attempts|report|recovery events|errors|failing seeds|test results)(?: for (?:details|context|evidence))?\.?$/i.test(text);
}

function verificationSummary(records: LedgerRecord[], events: LedgerRecord[]) {
  const summaries: string[] = [];
  for (const [testId, history] of Map.groupBy(records, e => e.testId)) {
    const check = history.findLast(e => e.action === 'verification_finished');
    if (!check) continue;
    const evidence = (check.result as Partial<Verified> | undefined)?.evidence;
    const samples = evidence?.replay ?? [];
    const passed = samples.filter(s => s.outcome === 'pass').length;
    const last = history.at(-1)!;
    summaries.push(`- ${testId}: replay seeds: ${samples.map(s => s.seed).join(', ') || 'none'}; ` +
      `passes: ${passed}/${samples.length}; missProbability: ${evidence?.missProbability ?? 'N/A'}; ` +
      `${check.verdict}; final: ${last.finalState ?? last.state}`);
    // Older ledgers have no assurance, and their reports must still match byte for byte.
    const assurance = evidence?.assurance;
    if (assurance && check.verdict === 'REPLAY_OK') {
      summaries.push(`  - Clean replay rules out remaining failure rates above ${(100 * assurance.maxRemainingRate).toFixed(1)}% ` +
        `(${100 * assurance.confidence}% confidence, assuming independent runs); seed controls the failure: ${assurance.seeded ? 'yes' : 'no'}`);
    } else if (assurance && check.verdict === 'INSUFFICIENT_EVIDENCE') {
      summaries.push(`  - Needed ${assurance.needed} fresh runs, but the limit allowed ${evidence.freshSeeds!.length}`);
    }
    const repair = events.find(e => e.testId === testId && e.action === 'sonar_repair_requested');
    if (Array.isArray(repair?.sonarIssues)) {
      summaries.push(`  - SonarQube issues sent back to Tirion: ${repair.sonarIssues.length}; round result: ${last.finalState ?? last.state}`);
    }
  }
  return summaries;
}

function duplicateEffects(runDir: string) {
  const done = readLedger(runDir, 'effects').filter(e => e.phase === 'DONE');
  return [...Map.groupBy(done, e => e.effectKey).values()].filter(rows => rows.length > 1).length;
}

function timeline(runDir: string) {
  const events = readLedger(runDir, 'events');
  const recoveries: string[] = [];
  const gaps = new Map<LedgerRecord, string>();
  let activeMs = 0;
  let active = false;
  let last: number | undefined;
  for (const event of events) {
    const { action, ts } = event;
    if (action === 'recovery') {
      const latency = event.restartToFirstAttemptMs === null ? 'no new attempt' : `${event.restartToFirstAttemptMs} ms`;
      recoveries.push(`- recovery at ${ts}: attempt seq ${event.lastSeq}, hash ${event.lastHash}; ` +
        `${event.completedRunKeys} completed runKeys; dropped tail: ${event.droppedTail}; restart to first attempt: ${latency}`);
    }
    const time = Date.parse(String(ts));
    // After a crash the last event is the end of observable activity. Don't
    // attribute the unobserved gap before the next resume to active time.
    if (action === 'stale_lock_recovered') {
      recoveries.push(`- stale lock recovered at ${ts}`);
      continue; // Preserve the previous activity boundary for the resume gap.
    }
    if (action === 'resumed') {
      const gap = last === undefined ? 'unknown' : `${time - last} ms`;
      gaps.set(event, gap);
      recoveries.push(`- resumed at ${ts} (gap since previous event: ${gap})`);
    } else if (active && last !== undefined) activeMs += time - last;
    if (action === 'shift_started' || action === 'resumed') active = true;
    if (action === 'shift_finished' || action === 'shift_stopped') active = false;
    last = time;
  }
  const start = events[0]?.ts;
  const end = events.at(-1)?.ts;
  const window = typeof start === 'string' && typeof end === 'string'
    ? `UTC: ${start} to ${end}  \nIST: ${ist(start)} to ${ist(end)}  \nActive time: ${activeMs} ms`
    : 'Window and active time unavailable (no events).';
  const work = events.filter(row => row.action === 'attempt_done');
  let longestGap = 0;
  for (let i = 1; i < work.length; i++) {
    longestGap = Math.max(longestGap, Date.parse(String(work[i]!.ts)) - Date.parse(String(work[i - 1]!.ts)));
  }
  const { used, limit, debits } = budgetTotals(events);
  const activity = `Longest gap between work events: ${longestGap} ms  \n` +
    `Tirion calls reserved: ${used}/${Number.isFinite(limit) ? limit : 'unknown'} · Debited: ${debits}`;
  const heartbeats = events.filter(row => row.action === 'heartbeat').length;
  const summary = events.findLast(row => row.action === 'report_summary' ||
    row.action === 'reporter_failed' || row.action === 'reporter_rejected')?.summary;
  const repairs = events.filter(e => ['fix_started', 'fix_finished', 'candidate_missing', 'verification_finished', 'publication_finished', 'publication_failed', 'publish_failed'].includes(String(e.action)));
  const fixGroups = [...Map.groupBy(repairs, e => e.testId)];
  const fixes = fixGroups.map(([id, records]) => {
    const last = records.at(-1)!;
    const attempts = records.filter(e => e.action === 'fix_finished').map(e =>
      `  - Attempt ${e.attempt}: ${e.state}${e.guardRule ? ` (guard: ${e.guardRule})` : ''}; Tirion: ${e.sessionId ?? 'unavailable'}${e.reason === 'sign_in_required' ? '; Tirion needs you to sign in again, then resume this run' : ''}`);
    return [`- ${id}: ${last.attempt} attempt(s), final: ${last.finalState ?? last.state}`,
      ...attempts, ...records.filter(e => e.action === 'verification_finished').map(e =>
        `  - Verification ${e.attempt}: ${e.verdict}${e.guardRule ? ` (guard: ${e.guardRule})` : ''}`),
      ...(last.gate ? [`  - Sonar gate: ${last.gate}${last.reason ? ` (${last.reason})` : ''}`] : []),
      ...(last.receiptId ? [`  - Receipt: ${last.receiptId}${last.url ? `; draft: ${last.url}` : ''}`] : []),
      ...(last.action === 'candidate_missing' ? ['  - candidate_missing'] : [])].join('\n');
  });
  const fixSummary = {
    fixed: fixGroups.filter(([, records]) =>
      records.findLast(e => e.action === 'verification_finished')?.verdict === 'REPLAY_OK').length,
    unverified: fixGroups.filter(([, records]) =>
      records.findLast(e => e.action === 'verification_finished')?.verdict !== 'REPLAY_OK').length,
    needsReview: fixGroups.filter(([, records]) => {
      const last = records.at(-1)!;
      return (last.finalState ?? last.state) === 'NEEDS_REVIEW';
    }).length,
  };
  const drafts = events.filter(e => e.action === 'publication_finished' && e.url);
  const approvals = [...new Map(drafts.map(e => [e.url, e])).values()].map(e =>
    `- ${e.url} · ${e.testId} · ${e.candidateSha ?? 'SHA unavailable'} · ${e.verification === 'VERIFIED' ? 'VERIFIED' : 'UNVERIFIED'}`);
  return { events, gaps, fixGroups, window, activity, work, fixes, fixSummary, approvals, verification: verificationSummary(repairs, events), heartbeats, recoveries, lastHash: events.at(-1)?.hash, summary };
}

export function reportData(runDir: string) {
  const rows = readAttempts(runDir);
  const unique = new Map(rows.map(row => [row.runKey, row]));
  const results = classify([...unique.values()]).map(result => ({ ...result,
    rate: result.failRate === null ? 'N/A' : `${(100 * result.failRate).toFixed(2)}%`,
  }));
  const totals = { pass: 0, fail: 0, error: 0 };
  const verdicts = new Map<string, number>();
  const manifest = readManifest(runDir);
  const compare = !manifest.target || manifest.expectedVerdicts.some(entry => entry.expectedVerdict);
  const expected = new Map(manifest.expectedVerdicts.map(entry => [entry.testId, entry.expectedVerdict]));
  const discrepancies: string[] = [];
  const table: string[] = [];
  for (const result of results) {
    const { testId, verdict, rate, failingSeeds, pass, fail, error } = result;
    totals.pass += pass;
    totals.fail += fail;
    totals.error += error;
    verdicts.set(verdict, (verdicts.get(verdict) ?? 0) + 1);
    const target = expected.get(testId);
    if (target !== verdict) discrepancies.push(`- ${testId}: expected ${target ?? 'unlisted'}, observed ${verdict}`);
    expected.delete(testId);
    table.push(`| ${testId} | ${verdict} | ${pass} | ${fail} | ${error} | ${failingSeeds.join(', ') || '—'} | ${rate} |`);
  }
  for (const [id, verdict] of expected) discrepancies.push(`- ${id}: expected ${verdict}, no attempts`);
  const errors = [...unique.values()].filter(row => row.outcome === 'error').map(row =>
    `- ${row.testId}, seed ${row.seed}: ${row.outputTail || 'no diagnostic'}`);
  const history = timeline(runDir);
  const { window, activity, work, fixes, fixSummary, approvals, verification, heartbeats, recoveries, lastHash, summary } = history;

  const mismatch: string[] = [];
  const fresh = readAttempts(runDir);
  const recount = new Map(fresh.map(row => [row.runKey, row]));
  if (fresh.length !== recount.size) mismatch.push(`${fresh.length - recount.size} duplicate runKeys`);
  const done = new Set<string>();
  for (const event of work) {
    const key = String(event.runKey);
    if (!recount.has(key)) mismatch.push(`attempt_done without attempt: ${key}`);
    if (done.has(key)) mismatch.push(`duplicate attempt_done: ${key}`);
    done.add(key);
  }
  for (const key of recount.keys()) {
    if (!done.has(key)) mismatch.push(`attempt without attempt_done: ${key}`);
  }
  if (fresh.at(-1)?.hash !== rows.at(-1)?.hash) mismatch.push('attempts changed during report');
  if (readLedger(runDir, 'events').at(-1)?.hash !== lastHash) mismatch.push('events changed during report');
  for (const [outcome, count] of Object.entries(totals)) {
    const actual = [...recount.values()].filter(row => row.outcome === outcome).length;
    if (count !== actual) mismatch.push(`${outcome}: reported ${count}, recounted ${actual}`);
  }
  const reconciliation = mismatch.length ? `Ledger mismatch: ${mismatch.join('; ')}`
    : 'Counts reconcile with a fresh recount of the ledger.';
  // The three-line lead admits what did not work before showing counts and tables.
  const unresolved = results.filter(result => result.verdict === 'intermittent' || result.verdict === 'consistently_failing').length;
  const lead = [
    `- Fixed: ${fixSummary.fixed} test(s) verified by replay; ${approvals.length} draft PR(s) opened.`,
    `- Failed: ${totals.fail} failed attempt(s) and ${totals.error} error(s); ${unresolved} test(s) still intermittent or consistently failing; ${fixSummary.unverified} fixer run(s) without a verified patch.`,
    `- Needs a human: ${fixSummary.needsReview} test(s) awaiting review; ${approvals.length} draft PR(s) to review and merge (nothing is auto-merged).`,
  ];
  const duplicates = duplicateEffects(runDir);
  const body = [
    window, '',
    `Attempts run: ${unique.size} (pass: ${totals.pass}, fail: ${totals.fail}, error: ${totals.error})`,
    `Work events (attempt_done): ${work.length} · Heartbeats: ${heartbeats}`, activity, '',
    '## Verdicts', '', [...verdicts].map(([name, count]) => `${name}: ${count}`).join(', '), '',
    '| Test | Verdict | Pass | Fail | Error | Failing seeds | Observed fail rate |',
    '| --- | --- | ---: | ---: | ---: | --- | ---: |', ...table, '',
    ...(manifest.config?.sandbox ? [`Tests ran in Docker (${manifest.config.sandbox}): no network, read-only source, no host credentials. Tirion ran on the host.`, ''] : []),
    // Older runs did not record this, and their reports must still match.
    ...(history.events.some(event => event.shellSandboxed === true) ? ['Tirion\'s shell commands ran under its operating system sandbox.', ''] : []),
    ...(manifest.target ? [manifest.framework ? `Test framework: ${manifest.framework}. Seed reaches ${seedReach[manifest.framework]}.`
      : 'FLAKE_SEED supplied; seeded: unknown. Tests ignoring it are plain repetitions.', '',
      ...(manifest.dirty ? ['Target working tree was dirty (--allow-dirty).', ''] : []),
      ...(!manifest.sonarProjectKey ? ['Sonar gate: unknown (no sonarProjectKey configured).', ''] : [])] : []),
    `## Comparison with ${manifest.target ? 'flakeledger.json' : 'fixture/MANIFEST.json'}`, '',
    compare ? discrepancies.join('\n') || 'MATCH' : 'No expected verdicts provided; comparison omitted.', '',
    '## Fixer', '', fixes.join('\n') || 'No attempts.', '',
    '## Errors', '', errors.join('\n') || 'None.', '',
    '## Recovery events', '', recoveries.join('\n') || 'None.', '',
    '## Verification', '', verification.join('\n') || 'None.', '',
    `Duplicate effects: ${duplicates}`, '',
    '## Pending approvals', '', approvals.join('\n') || 'None.', '', reconciliation, '',
    ...(isReporterNote(summary) ? ['## Reporter note (model-written, not evidence)', '', summary, ''] : []),
  ].join('\n');
  return { body, lead, history, unique, results, manifest, reconciliation, duplicates };
}

export type ReportData = ReturnType<typeof reportData>;

export function markdown({ body, lead }: ReportData, secrets?: string[], includeLead = true) {
  return scrub(['# Morning report', '', ...(includeLead ? [...lead, ''] : []), body].join('\n'), secrets);
}

export function renderReport(runDir: string, secrets?: string[], options: { lead?: boolean } = {}): string {
  return markdown(reportData(runDir), secrets, options.lead);
}

export function buildReport(runDir: string): string {
  const data = reportData(runDir);
  const report = markdown(data);
  const path = safePath(runDir, 'morning-report.md');
  // Preserve already-reconciled historical evidence, including the pre-lead layout.
  const existing = existsSync(path) ? readFileSync(path, 'utf8') : undefined;
  const html = renderDashboard(runDir, data);
  if (existing !== report && existing !== markdown(data, undefined, false)) writeFileSync(path, report);
  writeFileSync(safePath(runDir, 'morning-report.html'), html);
  return scrub(report);
}

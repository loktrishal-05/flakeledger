import { existsSync } from 'node:fs';
import { budgetTotals } from '../../budget.ts';
import { classify } from '../../classify.ts';
import { diagnostic, loadLines, verifyChain, type LedgerRecord } from '../../ledger.ts';
import { readManifest, validateAttempts } from '../../run-data.ts';
import { safePath } from '../../safe-path.ts';
import type { Receipt } from '../../receipt.ts';
import type { Verified } from '../../verifier.ts';
import { detectCapabilities } from '../term/caps.ts';
import { TuiApp } from './app.ts';
import type { View } from './view.ts';

type Manifest = ReturnType<typeof readManifest>;
type Input = { manifest: Manifest; attempts: LedgerRecord[]; events: LedgerRecord[]; effects: LedgerRecord[]; receipts: LedgerRecord[] };

export function readWatch(runDir: string): Input {
  const manifest = readManifest(runDir);
  const read = (name: string) => {
    const path = safePath(runDir, name + '.jsonl');
    if (name === 'events' && !existsSync(path)) throw new Error('Waiting for events ledger');
    return loadLines(path).records;
  };
  return { manifest, attempts: read('attempts'), events: read('events'), effects: read('effects'), receipts: read('receipts') };
}

export function projectWatch(input: Input) {
  for (const name of ['attempts', 'events', 'effects', 'receipts'] as const) {
    const check = verifyChain(input[name]);
    if (!check.ok) throw new Error(name + ' chain invalid at ' + check.firstBadSeq);
  }
  const { manifest, events, receipts, effects } = input;
  const attempts = [...new Map(validateAttempts(input.attempts).map(row => [row.runKey, row])).values()];
  const groups = Map.groupBy(attempts, row => row.testId);
  const histories = Map.groupBy(events, row => row.testId);
  const tests = classify(attempts).map(row => {
    const history = histories.get(row.testId) ?? [];
    const fix = history.findLast(e => e.action === 'fix_started');
    const current = fix ? history.filter(e => e.seq >= fix.seq) : history;
    const last = current.findLast(e => typeof e.state === 'string');
    const finished = current.findLast(e => e.action === 'verification_finished');
    const result = finished?.result as Partial<Verified> | undefined;
    const candidate = current.findLast(e => e.action === 'verification_candidate')?.candidateSha ?? result?.candidateSha;
    const receipt = receipts.findLast(e => (e.test as Receipt['test'])?.id === row.testId &&
      (e.change as Receipt['change'])?.candidateSha === candidate);
    const samples = current.filter(e => e.action === 'verification_sample' && e.candidateSha === candidate);
    const recent = groups.get(row.testId)!.slice(-32);
    return { ...row, recent, last, finished, result, candidate, receipt, samples };
  });
  const phase = events.findLast(e => ['shift_started', 'resumed', 'shift_finished', 'shift_stopped'].includes(String(e.action)));
  return { manifest, tests, attempts: attempts.length, phase, latest: events.at(-1), budget: budgetTotals(events),
    records: input.attempts.length + events.length + effects.length + receipts.length,
    pending: [...Map.groupBy(effects, e => e.effectKey).values()].filter(rows => rows.at(-1)?.phase === 'INTENT').length };
}

type Desk = ReturnType<typeof projectWatch>;
function evidence(row: Desk['tests'][number]) {
  const { result, samples, receipt, recent, last, finished } = row;
  const base = result?.evidence?.base ?? samples.filter(e => e.stage === 'base').map(e => e.sample as Verified['evidence']['base'][number]);
  const replay = result?.evidence?.replay ?? samples.filter(e => e.stage === 'replay').map(e => e.sample as Verified['evidence']['replay'][number]);
  const fresh = result?.evidence?.freshSeeds;
  const count = (rows: typeof replay, outcome: string) => rows.filter(s => s.outcome === outcome).length;
  const replayLine = (rows: typeof replay) => count(rows, 'pass') + '/' + rows.length + ' passed (observed)';
  const attempt = recent.at(-1)!;
  return [
    row.testId + ' | ' + row.verdict,
    'Pass ' + row.pass + ' | Fail ' + row.fail + ' | Runner errors ' + row.error,
    'Latest seed ' + attempt.seed + ' order ' + attempt.order + ' ' + attempt.outcome + ' ' + attempt.durationMs + 'ms',
    'Candidate ' + (row.candidate ?? 'pending') + ' | ' + (last?.state ?? 'pending'),
    'Base reproduction ' + count(base, 'fail') + '/' + base.length + ' reproduced',
    ...(fresh ? ['Failing replay ' + replayLine(replay.filter(s => !fresh.includes(s.seed))),
      'Fresh replay ' + replayLine(replay.filter(s => fresh.includes(s.seed)))] : ['Replay ' + replayLine(replay)]),
    'Verifier ' + (finished?.verdict ?? 'pending') + ' | Guard ' + (finished?.guardRule ?? last?.guardRule ?? 'see state'),
    'Receipt ' + (receipt?.receiptId ?? 'pending') + ' | Sonar ' + ((receipt?.sonar as Receipt['sonar'])?.gate ?? last?.gate ?? 'unknown'),
  ];
}

export class WatchDesk implements View {
  private data?: Desk;
  private error = '';
  private selected = 0;
  private inspect = false;
  private scroll = 0;
  private readonly source: () => Input;

  constructor(source: () => Input) { this.source = source; }

  refresh() {
    try {
      this.data = projectWatch(this.source());
      this.error = '';
    } catch (error) {
      this.data = undefined;
      this.error = diagnostic(error);
    }
  }

  get available() { return this.data !== undefined; } 

  summary() {
    const d = this.data;
    if (!d) return ['Watch desk | evidence unavailable', this.error];
    const { manifest, phase, tests, budget } = d;
    return ['Watch desk | ' + manifest.runId + ' | ' + (phase?.action ?? 'waiting'),
      'Attempts ' + d.attempts + ' | Flaky ' + tests.filter(t => t.verdict === 'intermittent').length +
        ' | Verified replay ' + tests.filter(t => t.finished?.verdict === 'REPLAY_OK').length +
        ' | Errors ' + tests.reduce((n, t) => n + t.error, 0),
      'Ledger chains valid | ' + d.records + ' records | Pending effects ' + d.pending,
      'Base ' + manifest.commit + ' | Tirion ' + budget.used + '/' + (Number.isFinite(budget.limit) ? budget.limit : '?'),
      'Latest ' + (d.latest?.action ?? 'waiting') + ' ' + (d.latest?.ts ?? '')];
  }

  draw: View['draw'] = (buf, rect, ctx) => {
    const { width, height, x, y } = rect;
    const { palette, symbols } = ctx;
    const header = this.summary();
    const tests = this.data?.tests ?? [];
    const selected = tests[this.selected];
    const details = selected ? evidence(selected) : [];
    const room = Math.max(0, height - header.length - 1);
    const listRoom = this.inspect ? 0 : Math.max(1, room - Math.min(8, Math.trunc(room / 2)));
    const start = Math.max(0, this.selected - listRoom + 1);
    const rows = tests.slice(start, start + listRoom).map((row, i) => {
      const marks = row.recent.map(a => ({ pass: symbols.pass, fail: symbols.fail, error: symbols.error })[a.outcome]).join('');
      return (start + i === this.selected ? '> ' : '  ') + marks.slice(-Math.max(4, Math.trunc(width / 4))) + ' ' + row.testId + ' ' + (row.last?.state ?? row.verdict);
    });
    const content = [...header, ...rows, ...details];
    this.scroll = this.inspect ? Math.max(0, Math.min(this.scroll, content.length - height + 1)) : 0;
    const lines = content.slice(this.scroll, this.scroll + Math.max(0, height - 1));
    for (const [i, line] of lines.entries()) buf.write(x, y + i, line, palette.style(i === 0 ? 'accent' : 'textPrimary'), width);
    if (height) buf.write(x, y + height - 1, this.inspect ? 'PgUp/PgDn scroll | Enter tests | q detach' : 'Up/Down select | Enter evidence | q detach', palette.style('textMuted'), width);
  };

  handle: View['handle'] = (event, ctx) => {
    if (event.type !== 'key') return false;
    if (event.name === 'q' || event.name === 'escape') ctx.exit();
    else if (event.name === 'enter') this.inspect = !this.inspect;
    else if (event.name === 'up') this.selected = Math.max(0, this.selected - 1);
    else if (event.name === 'down') this.selected = Math.min(Math.max(0, (this.data?.tests.length ?? 0) - 1), this.selected + 1);
    else if (this.inspect && event.name === 'pageup') this.scroll -= 5;
    else if (this.inspect && event.name === 'pagedown') this.scroll += 5;
    else return false;
    return true;
  };
}

export async function watchRun(runDir: string, config = {}) {
  const view = new WatchDesk(() => readWatch(runDir));
  view.refresh();
  const { stdin, stdout, env, platform } = process;
  if (!stdin.isTTY || !stdout.isTTY || env.TERM === 'dumb') {
    console.log(view.summary().map(diagnostic).join('\n'));
    return view.available ? 0 : 1;
  }
  const caps = detectCapabilities({ env, platform, isTTY: stdout.isTTY, columns: stdout.columns, rows: stdout.rows });
  const app = new TuiApp({ stdin, stdout, env, caps, config, root: view });
  // shortcut: full chain validation each poll, upgrade to incremental verification for very large runs.
  const timer = setInterval(() => { view.refresh(); app.ctx.requestRender(); }, 2000);
  try { return await app.start(); } finally { clearInterval(timer); }
}

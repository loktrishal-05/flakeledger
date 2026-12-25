import { loadLines, type LedgerRecord } from './ledger.ts';
import type { ReportData } from './report.ts';
import { ist } from './run-data.ts';
import { safePath } from './safe-path.ts';

type Escape = (value: unknown) => string;

// Ledger text is already scrubbed. Never reapply the rendering machine's secrets or home.
export function escapeText(value: unknown) {
  return String(value ?? '—')
    .replace(/(?:[a-z]:[\\/]|\\\\|(?<![\w.~:])\/)[^\s]*/gi, '[path]')
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

function time(event?: LedgerRecord) {
  return typeof event?.ts === 'string' && Number.isFinite(Date.parse(event.ts)) ? ist(event.ts) : '—';
}

// A failure alone isn't a flake: mark the first observation of both outcomes.
function firstFlake({ history, unique }: ReportData) {
  const seen = new Map<string, string>();
  for (const event of history.work) {
    const row = unique.get(String(event.runKey));
    if (!row || row.outcome === 'error') continue;
    if (seen.has(row.testId) && seen.get(row.testId) !== row.outcome) return { event, id: row.testId };
    seen.set(row.testId, row.outcome);
  }
}

function night(data: ReportData, html: Escape) {
  const { events, gaps } = data.history;
  const flake = firstFlake(data);
  const lines: string[] = [];
  const add = (event: LedgerRecord | undefined, label: string) =>
    lines.push(`<li><time>${time(event)}</time><span>${html(label)}</span></li>`);
  for (const event of events) {
    if (event === flake?.event) add(event, `First flake · ${flake.id}`);
    const { action, testId, attempt, state, guardRule } = event;
    const guard = guardRule ? ` · guard: ${guardRule}` : '';
    switch (action) {
      case 'shift_started': add(event, 'Hunt started'); break;
      case 'shift_stopped': add(event, 'Hunt stopped'); break;
      case 'stale_lock_recovered': add(event, 'Crash recovery · stale lock'); break;
      case 'recovery': add(event, `Recovery · ${event.completedRunKeys} completed runKeys`); break;
      case 'resumed': add(event, `Resumed · gap: ${gaps.get(event)}`); break;
      case 'fix_finished': add(event, `Fix ${attempt} · ${testId} · ${state}${guard}`); break;
      case 'verification_finished': add(event, `Replay ${attempt} · ${testId} · ${event.verdict}${guard}`); break;
      case 'sonar_repair_requested': add(event, `SONAR_REPAIR requested · ${testId}`); break;
      case 'publish_failed': case 'publication_failed': case 'publication_finished':
        add(event, `Publication · ${testId} · ${event.finalState ?? state} · SonarQube gate: ${event.gate ?? 'not recorded'}`);
        break;
    }
  }
  // Report regeneration is read-only with respect to the ledger; never use wall-clock time.
  const report = events.findLast(e => e.action === 'report_summary');
  add(report ?? events.at(-1), report ? 'Report summary recorded' : 'Last ledger event');
  return lines.join('\n');
}

function tests(dir: string, data: ReportData, html: Escape) {
  const receipts = loadLines(safePath(dir, 'receipts.jsonl')).records;
  const tasks = new Map(receipts.map(r => [r.receiptId, r.taskId]));
  const groups = new Map(data.history.fixGroups);
  return data.results.map(r => {
    const history = groups.get(r.testId) ?? [];
    const last = history.at(-1);
    const task = tasks.get(history.findLast(e => e.receiptId)?.receiptId);
    const receipt = typeof task === 'string' && /^[\w-]+$/.test(task)
      ? `<a href="receipts/${html(task)}.md">Receipt</a>` : '—';
    const url = history.findLast(e => e.action === 'publication_finished' && e.url)?.url;
    const draft = typeof url === 'string' && /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/.test(url)
      ? `<a href="https://github.com/${html(url.slice('https://github.com/'.length))}" rel="noreferrer">Draft PR</a>` : '—';
    return `<tr><th>${html(r.testId)}</th><td>${html(r.verdict)}</td><td>${r.pass}</td><td>${r.fail}</td><td>${r.error}</td><td>${r.rate}</td><td>${html(last?.finalState ?? last?.state)}</td><td>${receipt}</td><td>${draft}</td></tr>`;
  }).join('\n');
}

function usage(events: LedgerRecord[], html: Escape) {
  let tokens = 0, cost = 0, metered = 0, priced = 0;
  const fixes = events.filter(e => e.action === 'fix_finished');
  const rows = fixes.map(e => {
    const u = (e.usage ?? {}) as Record<string, number>;
    // Cache and reasoning counters are subsets, not additional tokens.
    const count = u.total_tokens ?? ((u.input_tokens ?? 0) + (u.output_tokens ?? 0));
    const known = Number.isFinite(u.total_tokens ?? u.input_tokens ?? u.output_tokens) && Number.isFinite(count);
    const usd = e.estimatedCostUsd ?? u.estimated_cost_usd ?? u.estimatedCostUsd;
    if (known) { tokens += count; metered++; }
    if (typeof usd === 'number' && Number.isFinite(usd)) { cost += usd; priced++; }
    return `<tr><th>${html(e.testId)} · ${html(e.attempt)}</th><td>${html(e.effectiveModel ?? e.model)}</td><td>${known ? count : '—'}</td><td>${Number.isFinite(usd) ? html(usd) : '—'}</td></tr>`;
  });
  const total = (n: number, value: number) => n ? `${value} (${n} of ${fixes.length})` : '—';
  return `${rows.join('\n')}<tr><th colspan="2">Total recorded</th><td>${total(metered, tokens)}</td><td>${total(priced, Number(cost.toFixed(6)))}</td></tr>`;
}

export const css = `
:root{color-scheme:light dark;--bg:#f4f6f8;--paper:white;--ink:#172942;--line:#cbd5df;--accent:#00685d;--warn:#af3a19;--review:#6749ab}
@media(prefers-color-scheme:dark){:root{--bg:#101823;--paper:#182536;--ink:#edf4ff;--line:#41536a;--accent:#72e6cb;--warn:#ffac8b;--review:#c6afff}}
body{margin:auto;padding:3vw;max-width:1150px;background:var(--bg);color:var(--ink);font:16px/1.5 system-ui;overflow-wrap:anywhere}
h1{font-size:2.5rem;margin:0}h2{margin:2rem 0 .6rem}a,time,strong{color:var(--accent)}
section{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(270px,100%),1fr));gap:1rem}
article,div,ol,footer{background:var(--paper);border:1px solid var(--line);border-radius:12px;padding:1rem}
strong{display:block;font-size:1.6rem}article:nth-child(2) strong{color:var(--warn)}article:last-child strong{color:var(--review)}
li{display:flex;gap:1rem;padding:.5rem 0}time,code{font: .9rem/1.7 monospace}time{flex:none}
div{overflow:auto}table{border-collapse:collapse;width:100%;text-align:left;font-variant-numeric:tabular-nums}th,td{padding:.65rem;border-bottom:1px solid var(--line);min-width:4rem}th:first-child{min-width:12rem}footer{margin-top:2rem}
@media(max-width:700px){li{display:grid;gap:.1rem}}`;

export function renderDashboard(dir: string, data: ReportData) {
  const html = escapeText;
  const { events, lastHash } = data.history;
  const tiles = data.lead.map(line => {
    const split = line.indexOf(':');
    return `<article><strong>${html(line.slice(2, split))}</strong>${html(line.slice(split + 2))}</article>`;
  });
  return `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>FlakeLedger · Morning report</title><style>${css}</style>
<header><b>FlakeLedger</b><h1>Morning report</h1>
<p>IST · ${time(events[0])} to ${time(events.at(-1))}<br>Commit <code>${html(data.manifest.commit)}</code></p>
<p>Models propose; code and execution decide.</p></header>
<section>${tiles.join('\n')}</section>
<h2>Night timeline · IST</h2><ol>${night(data, html)}</ol>
<h2>Per-test results</h2><div><table><thead><tr><th>Test</th><th>Verdict</th><th>Pass</th><th>Fail</th><th>Error</th><th>Fail rate</th><th>Fix state</th><th>Receipt</th><th>Draft PR</th></tr></thead>
<tbody>${tests(dir, data, html)}</tbody></table></div>
<h2>Tirion usage</h2><div><table><thead><tr><th>Test · attempt</th><th>Model</th><th>Tokens</th><th>Estimated cost (USD)</th></tr></thead>
<tbody>${usage(events, html)}</tbody></table></div>
<footer><b>Integrity</b><p>Last ledger hash: <code>${html(lastHash)}</code></p>${html(data.reconciliation)}<br>Duplicate effects: ${data.duplicates}</footer>
</html>\n`;
}

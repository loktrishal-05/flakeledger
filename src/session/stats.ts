import { parseArgs } from 'node:util';
import { dataDir } from '../config/paths.ts';
import type { AgentEvent } from '../agent/events.ts';
import { SessionStore } from './store.ts';

function totals() {
  return { turns: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 };
}
type Totals = ReturnType<typeof totals>;
function bucket(map: Map<string, Totals>, key: string) {
  const value = map.get(key) ?? totals();
  map.set(key, value);
  return value;
}

function count(row: Totals, event: AgentEvent) {
  if (event.type === 'turn.end') row.turns++;
  if (event.type === 'usage') {
    row.inputTokens += event.inputTokens;
    row.outputTokens += event.outputTokens;
    row.costUsd += event.costUsd ?? 0;
  }
}

const tokens = (row: Totals) => row.inputTokens + row.outputTokens;

export async function collectStats(store: SessionStore, { cwd, days }: { cwd?: string; days?: number } = {}) {
  if (days !== undefined && (!Number.isSafeInteger(days) || days < 1)) throw new RangeError('Expected positive integer days');
  const today = new Date().setUTCHours(0, 0, 0, 0);
  const since = days ? today - (days - 1) * 86400000 : -Infinity;
  const total = totals();
  const sessions = new Map<string, Totals>();
  const models = new Map<string, Totals>();
  const daily = new Map<string, Totals>();
  const tools = new Map<string, number>();
  const files = new Set<string>();
  for (const meta of await store.list({ cwd, limit: Number.MAX_SAFE_INTEGER })) {
    const { events, integrity } = await store.load(meta.id);
    if (!integrity.ok) throw new Error('Invalid session chain ' + meta.id);
    for (const event of events) {
      const time = Date.parse(event.at);
      if (time < since) continue;
      const day = new Date(time).toISOString().slice(0, 10);
      count(total, event);
      count(bucket(sessions, meta.id), event);
      count(bucket(daily, day), event);
      if (event.type === 'usage') {
        const model = bucket(models, event.model);
        count(model, event);
        model.turns++;
      }
      if (event.type === 'tool.call') tools.set(event.tool, (tools.get(event.tool) ?? 0) + 1);
      if (event.type === 'file.changed') files.add(JSON.stringify([meta.cwdHash ?? meta.cwd, event.path]));
    }
  }
  const topModels = Array.from(models, ([model, row]) => ({ model, ...row }))
    .sort((a, b) => tokens(b) - tokens(a) || a.model.localeCompare(b.model));
  return { sessions: sessions.size, ...total, toolCalls: Object.fromEntries(tools), filesChanged: files.size,
    topModels, bySession: Object.fromEntries(sessions),
    perDay: Object.fromEntries([...daily].sort(([a], [b]) => a.localeCompare(b))) };
}

type Stats = Awaited<ReturnType<typeof collectStats>>;
const DAY = 86_400_000;
const grouped = (n: number) => n.toLocaleString("en-US");

// Every day in the range gets a row, so quiet days read as gaps instead of disappearing.
function dayRange(perDay: Record<string, Totals>) {
  const dates = Object.keys(perDay).sort((a, b) => a.localeCompare(b));
  if (!dates.length) return [];
  const rows: [string, Totals][] = [];
  for (let t = Date.parse(dates[0]!); t <= Date.parse(dates.at(-1)!); t += DAY) {
    const date = new Date(t).toISOString().slice(0, 10);
    rows.push([date, perDay[date] ?? totals()]);
  }
  return rows;
}

export function formatStats(stats: Stats, { ascii = process.env.TERM === "dumb" } = {}) {
  const [block, dot] = ascii ? ["#", "|"] : ["█", "·"];
  const days = dayRange(stats.perDay);
  const labels = [...days.map(([date]) => date), ...stats.topModels.map(row => row.model), "Total"];
  const width = Math.max(10, ...labels.map(label => label.length));
  const peak = days.reduce((max, [, row]) => Math.max(max, tokens(row)), 1);
  const line = (label: string, row: Totals, bar = "") => [label.padEnd(width), String(row.turns).padStart(6),
    grouped(row.inputTokens).padStart(11), grouped(row.outputTokens).padStart(9), ("$" + row.costUsd.toFixed(4)).padStart(10), bar]
    .join("  ").trimEnd();
  const header = (label: string) => [label.padEnd(width), "Turns".padStart(6), "Input".padStart(11), "Output".padStart(9),
    "Cost".padStart(10)].join("  ");
  const files = stats.filesChanged === 1 ? "1 file changed" : stats.filesChanged + " files changed";
  const tools = Object.entries(stats.toolCalls).sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]));
  return [
    [`${stats.sessions} sessions`, `${stats.turns} turns`, files].join(` ${dot} `),
    "",
    header("Day (UTC)"),
    ...days.map(([date, row]) => line(date, row, block.repeat(Math.round(tokens(row) / peak * 12)))),
    line("Total", stats),
    "",
    header("Model"),
    ...stats.topModels.map(row => line(row.model, row)),
    "",
    "Tools  " + (tools.map(([tool, n]) => tool + " " + n).join(` ${dot} `) || "none"),
  ].join("\n");
}

export async function statsCommand(args: string[], cwd: string, store = new SessionStore(dataDir())) {
  const { values } = parseArgs({ args, options: {
    days: { type: 'string' }, project: { type: 'boolean' }, json: { type: 'boolean' },
  } });
  const stats = await collectStats(store, { cwd: values.project ? cwd : undefined,
    days: values.days === undefined ? undefined : Number(values.days) });
  console.log(values.json ? JSON.stringify(stats) : formatStats(stats));
  return 0;
}

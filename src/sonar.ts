import { setTimeout as delay } from 'node:timers/promises';
import { scrub } from './ledger.ts';
import { RemoteChanged } from './remote.ts';
import { publicationCommands } from './publisher.ts';

const project = 'loktrishal-05_flakeledger';
const validHead = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const cloud = 'https://sonarcloud.io';
type Gate = 'pass' | 'fail' | 'unknown';
type Gh = (...args: string[]) => Promise<string>;
interface Query {
  projectKey?: string;
  pullRequest?: number | string;
  branch?: string;
  fetch?: typeof fetch;
  signal?: AbortSignal;
  publicOnly?: boolean;
}

interface Evidence {
  gate: Gate;
  revision?: string;
  reasons: string[];
}

function failedConditions(conditions: unknown): string[] {
  if (!Array.isArray(conditions)) return [];
  return conditions.filter(c => c?.status === 'ERROR' && typeof c.metricKey === 'string')
    .map(c => `${c.metricKey}: ${c.actualValue} (failed ${c.comparator} ${c.errorThreshold})`);
}

async function request(query: Query, url: URL) {
  const token = query.publicOnly ? undefined : process.env.SONAR_TOKEN;
  try {
    const response = await (query.fetch ?? fetch)(url, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      signal: query.signal ?? AbortSignal.timeout(10_000), redirect: 'error',
    });
    if (response.ok) return await response.json();
  } catch {
    // No usable response. Never persist exceptions containing request credentials.
  }
}

export interface SonarIssue {
  rule: string;
  severity: string;
  type: string;
  message: string;
  file: string;
  line?: number;
}

export async function prIssues(query: { projectKey?: string; pullRequest: number; fetch?: typeof fetch; signal?: AbortSignal }): Promise<SonarIssue[]> {
  const url = new URL('/api/issues/search', cloud);
  url.search = new URLSearchParams({ componentKeys: query.projectKey ?? project,
    pullRequest: String(query.pullRequest), resolved: 'false', ps: '50' }).toString();
  const rows = (await request(query, url))?.issues;
  if (!Array.isArray(rows)) return [];
  const issues: SonarIssue[] = [];
  for (const row of rows.slice(0, 20)) {
    const { rule, severity, type, message, component, line } = row ?? {};
    if (![rule, severity, type, message, component].every(value => typeof value === 'string' && value.trim()) ||
        (line !== undefined && (!Number.isSafeInteger(line) || line < 1))) return [];
    const separator = component.indexOf(':');
    if (separator < 1 || separator === component.length - 1) return [];
    issues.push({ rule, severity, type, message: scrub(message).slice(0, 300), file: component.slice(separator + 1), line });
  }
  return issues;
}

function gateOf(status: unknown): Gate {
  if (status === 'OK') return 'pass';
  if (status === 'ERROR') return 'fail';
  return 'unknown';
}

async function lookup(query: Query): Promise<Evidence> {
  const url = new URL('/api/qualitygates/project_status', cloud);
  url.searchParams.set('projectKey', query.projectKey ?? project);
  if (query.pullRequest !== undefined) url.searchParams.set('pullRequest', String(query.pullRequest));
  else if (query.branch) url.searchParams.set('branch', query.branch);
  const status = (await request(query, url))?.projectStatus;
  const gate = gateOf(status?.status);
  return { gate, revision: status?.revision, reasons: gate === 'fail' ? failedConditions(status.conditions) : [] };
}

export async function gateStatus(query: Query = {}): Promise<Gate> {
  return (await lookup(query)).gate;
}

export async function prCheckConclusion(headSha: string, gh: Gh = publicationCommands(process.cwd()).gh): Promise<Gate> {
  if (!validHead.test(headSha)) return 'unknown';
  try {
    const response = JSON.parse(await gh('api', `repos/{owner}/{repo}/commits/${headSha}/check-runs`));
    const checks = response.check_runs.filter((run: { name: string }) => run.name === 'SonarCloud Code Analysis');
    const check = checks[0];
    if (checks.length !== 1 || check.head_sha !== headSha || check.status !== 'completed' ||
        !['sonarqubecloud', 'sonarcloud'].includes(check.app?.slug)) return 'unknown';
    if (check.conclusion === 'success') return 'pass';
    if (check.conclusion === 'failure') return 'fail';
  } catch (error) {
    if (error instanceof RemoteChanged) throw error;
    // Missing CLI, credentials, permissions or malformed GitHub data.
  }
  return 'unknown';
}

interface Poll extends Query {
  pullRequest: number;
  headSha: string;
  gh?: Gh;
  repoDir?: string;
  timeoutMs: number;
  initialDelayMs?: number;
}

async function checkHead(options: Poll, signal: AbortSignal): Promise<Evidence> {
  const query = () => ({ ...options, signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]) });
  const url = new URL('/api/project_pull_requests/list', cloud);
  url.searchParams.set('project', options.projectKey ?? project);
  const rows = (await request(query(), url))?.pullRequests;
  const pr = Array.isArray(rows) && rows.find(row => row?.key === String(options.pullRequest));
  const listed = pr?.commit?.sha === options.headSha ? gateOf(pr?.status?.qualityGateStatus) : 'unknown';
  if (signal.aborted || listed === 'pass') return { gate: listed, reasons: [] };

  const result = await lookup(query());
  if (listed === 'fail') {
    const stale = result.revision && result.revision !== options.headSha;
    return { gate: 'fail', reasons: stale ? [] : result.reasons };
  }
  if (signal.aborted) return { gate: 'unknown', reasons: [] };
  if (result.revision === options.headSha && result.gate !== 'unknown') return result;
  const gh = options.gh ?? publicationCommands(options.repoDir ?? process.cwd(), signal).gh;
  const gate = await prCheckConclusion(options.headSha, gh);
  return { gate, reasons: [] };
}

export async function pollGate(options: Poll) {
  const link = new URL('/dashboard', cloud);
  link.searchParams.set('id', options.projectKey ?? project);
  link.searchParams.set('pullRequest', String(options.pullRequest));
  const pending = { gate: 'unknown' as const, link: link.href, reasons: [] };
  if (!validHead.test(options.headSha) || options.timeoutMs < 1 || options.signal?.aborted) return pending;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.trunc(options.timeoutMs));
  const signal = options.signal ? AbortSignal.any([controller.signal, options.signal]) : controller.signal;
  let wait = options.initialDelayMs ?? 1000;
  const expired = new Promise<typeof pending>(resolve => {
    signal.addEventListener('abort', () => resolve(pending), { once: true });
  });
  async function poll() {
    while (!signal.aborted) {
      const { gate, reasons } = await checkHead(options, signal);
      if (signal.aborted) return pending;
      if (gate !== 'unknown') {
        if (gate === 'fail' && !reasons.length) reasons.push('SonarCloud Code Analysis failed');
        return { gate, reasons, link: link.href };
      }
      await delay(wait, undefined, { signal }).catch(() => undefined);
      wait = Math.min(10_000, wait * 2);
    }
    return pending;
  }
  try {
    return await Promise.race([poll(), expired]);
  } finally {
    clearTimeout(timer);
  }
}

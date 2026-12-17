import { setTimeout as delay } from 'node:timers/promises';
import { RemoteChanged } from './remote.ts';
import { publicationCommands } from './publisher.ts';

const project = 'loktrishal-05_flakeledger';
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

async function lookup(query: Query): Promise<Evidence> {
  const url = new URL('/api/qualitygates/project_status', cloud);
  url.searchParams.set('projectKey', query.projectKey ?? project);
  if (query.pullRequest !== undefined) url.searchParams.set('pullRequest', String(query.pullRequest));
  else if (query.branch) url.searchParams.set('branch', query.branch);
  const token = query.publicOnly ? undefined : process.env.SONAR_TOKEN;
  try {
    const response = await (query.fetch ?? fetch)(url, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      signal: query.signal ?? AbortSignal.timeout(10_000), redirect: 'error',
    });
    if (response.ok) {
      const { projectStatus: status } = await response.json();
      if (status?.status === 'OK') return { gate: 'pass', revision: status.revision, reasons: [] };
      if (status?.status === 'ERROR') {
        return { gate: 'fail', revision: status.revision, reasons: failedConditions(status.conditions) };
      }
    }
  } catch {
    // No usable response. Never persist exceptions containing request credentials.
  }
  return { gate: 'unknown', reasons: [] };
}

export async function gateStatus(query: Query = {}): Promise<Gate> {
  return (await lookup(query)).gate;
}

export async function prCheckConclusion(headSha: string, gh: Gh = publicationCommands(process.cwd()).gh): Promise<Gate> {
  if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(headSha)) return 'unknown';
  try {
    const response = JSON.parse(await gh('api', `repos/{owner}/{repo}/commits/${headSha}/check-runs`));
    const checks = response.check_runs.filter((run: { name: string }) => run.name === 'SonarCloud Code Analysis');
    const check = checks[0];
    if (checks.length !== 1 || check.head_sha !== headSha || check.status !== 'completed' ||
        check.app?.slug !== 'sonarcloud') return 'unknown';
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
  const result = await lookup({ ...options, signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]) });
  // PR status alone can still describe the previous push.
  if (signal.aborted) return { gate: 'unknown', reasons: [] };
  if (result.revision === options.headSha || (!result.revision && result.gate === 'fail')) return result;
  const gh = options.gh ?? publicationCommands(options.repoDir ?? process.cwd(), signal).gh;
  const gate = await prCheckConclusion(options.headSha, gh);
  return { gate, reasons: [] };
}

export async function pollGate(options: Poll) {
  const link = new URL('/dashboard', cloud);
  link.searchParams.set('id', options.projectKey ?? project);
  link.searchParams.set('pullRequest', String(options.pullRequest));
  const pending = { gate: 'unknown' as const, link: link.href, reasons: [] };
  if (options.timeoutMs < 1 || options.signal?.aborted) return pending;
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

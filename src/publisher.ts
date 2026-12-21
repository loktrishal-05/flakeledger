import { execFile } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { dirname } from 'node:path';
import { safePath } from './safe-path.ts';
import type { chaosHook } from './chaos.ts';
import { effects } from './effects.ts';
import { resolveExecutable } from './exec-path.ts';
import { killTree } from './kill-tree.ts';
import { nodeScript } from './fixer.ts';
import { readLedger } from './run-data.ts';
import { remoteGuard } from './remote.ts';
import { publicationIssues } from './security/scan.ts';
import { scrub, effectKey } from './ledger.ts';
import { environment } from './omega/tirion.ts';
import { writeReceipt, type Receipt } from './receipt.ts';

const root = realpathSync(dirname(import.meta.dirname));

export class HeadMismatch extends Error {}

export interface PublicationOptions {
  publish?: boolean;
  sonarFetch?: typeof fetch;
  gitRemote?: (...args: string[]) => Promise<string>;
}

interface Options extends PublicationOptions {
  runDir: string;
  repoDir: string;
  receipt: Receipt;
  chaos?: ReturnType<typeof chaosHook>;
}

export function publicationCommands(repoDir: string, signal?: AbortSignal, runDir?: string) {
  const guard = remoteGuard(repoDir, runDir);
  async function execute(command: string, args: string[]) {
    const script = nodeScript(command);
    const env = { ...environment(), GH_TOKEN: process.env.GH_TOKEN ?? process.env.GITHUB_TOKEN,
      GH_PROMPT_DISABLED: '1', GIT_TERMINAL_PROMPT: '0' };
    const executable = resolveExecutable(script ? process.execPath : command);
    return new Promise<string>((done, reject) => {
      const child = execFile(executable, script ? [safePath(root, script), ...args] : args,
        { cwd: repoDir, env, signal, windowsHide: true }, (error, stdout) => {
          clearTimeout(timer);
          if (error) reject(new Error('Publication command failed'));
          else done(stdout.trim());
        });
      child.stdin?.end();
      const timer = setTimeout(() => killTree(child, 5000), 30_000);
    });
  }
  return {
    git: (...args: string[]) => execute('git', args),
    guard,
    async gh(...args: string[]) {
      if (args[1] === 'edit') {
        const issues = publicationIssues(repoDir, args.join('\n'), runDir);
        if (issues.length) throw new Error(issues.join('\n'));
      }
      await guard();
      return execute(process.env.FLAKELEDGER_GH || 'gh', args);
    },
  };
}

export function draftTitle(testId: string) {
  return Array.from(scrub(`Fix flaky test: ${testId}`)).slice(0, 100).join('');
}

export async function publish(options: Options) {
  const { receipt, runDir, repoDir, chaos } = options;
  const { taskId, change: { branch, candidateSha } } = receipt;
  if (branch !== `fix/${taskId}` || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(candidateSha)) {
    throw new Error('Invalid publication target');
  }
  const body = writeReceipt(runDir, receipt);
  if (!options.publish) return;
  const issues = publicationIssues(repoDir, draftTitle(receipt.test.id) + '\n' + body, runDir);
  if (issues.length) throw new Error(issues.join('\n'));
  const commands = publicationCommands(repoDir, undefined, runDir);
  const git = options.gitRemote ?? commands.git;
  const { gh } = commands;
  const ref = `refs/heads/${branch}`;
  const withEffect = effects(runDir, kind => chaos?.(kind === 'push' ? 'push-intent' : 'pr-intent'));
  const prior = receipt.sonar.repairRounds ? readLedger(runDir, 'events').findLast(e =>
    e.action === 'publication_finished' && e.state === 'SONAR_REPAIR' && e.testId === receipt.test.id) : undefined;
  async function remoteHead(reconciling = false) {
    const remote = await git('ls-remote', '--heads', 'origin', ref);
    if (!remote || (reconciling && prior?.candidateSha && remote === `${prior.candidateSha}\t${ref}`)) return;
    if (remote !== `${candidateSha}\t${ref}`) throw new HeadMismatch('Remote branch differs from verified candidate');
    return candidateSha;
  }
  await withEffect(effectKey(taskId, 'push', candidateSha), 'push', async () => {
    await commands.guard();
    await git('push', 'origin', `${candidateSha}:${ref}`);
    return candidateSha;
  }, () => remoteHead(true));
  if (!await remoteHead()) throw new HeadMismatch('Remote branch missing');
  const priorUrl = prior?.url;
  async function findPr(url?: string): Promise<string | undefined> {
    const expected = url ?? priorUrl;
    let existing = Boolean(receipt.sonar.repairRounds || url);
    for (let attempt = 0; attempt < 5; attempt++) {
      if (attempt) await delay(2000);
      const rows = JSON.parse(await gh('pr', 'list', '--head', branch, '--json', 'number,url,headRefOid', '--state', 'all'));
      if (!Array.isArray(rows)) throw new Error('Invalid PR response');
      if (!existing && !rows.length) return;
      existing = true;
      const match = rows.find(row => row.headRefOid === candidateSha && (!expected || row.url === expected));
      if (match?.url && typeof match.url === 'string') return match.url;
      if (url) break;
    }
    throw new HeadMismatch('No matching PR head');
  }
  return withEffect(effectKey(taskId, 'pr', candidateSha), 'pr', async () => {
    const existing = await findPr();
    if (existing) return existing;
    const url = await gh('pr', 'create', '--draft', '--head', branch, '--title', draftTitle(receipt.test.id), '--body', body);
    if (!url) throw new Error('Missing PR URL');
    if (!await findPr(url)) throw new Error('Cannot confirm created PR');
    return url;
  }, findPr);
}

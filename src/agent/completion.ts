import { lstatSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { classifyCommand } from '../security/command.ts';
import type { VerificationRecord, VerificationStatus } from './events.ts';
import { isSensitivePath } from './sensitive.ts';
import { digest } from './tools/read.ts';
import type { FileChange, ToolContext } from './tools/types.ts';
import { checkedRead, listProjectFiles, projectFileLimit, relativeLabel, resolveInside } from './tools/util.ts';

type Candidate = { hash: string; changed: boolean };
type Attempt = { command: string; hash: string };
type Status = { status: VerificationStatus; candidateHash?: string };

function isCheck(command: string, cwd: string) {
  if (/[|;&<>#()\r\n]/.test(command)) return false;
  const policy = classifyCommand(command, cwd);
  if (policy.segments.length !== 1 || policy.classification === 'restricted') return false;
  const [name, ...args] = policy.segments[0]!;
  const executable = name!.toLowerCase().replace(/\.(?:exe|cmd)$/, '');
  if (['npm', 'pnpm', 'yarn', 'bun'].includes(executable)) {
    const script = args[0] === 'run' ? args[1] : args[0];
    const length = args[0] === 'run' ? 2 : 1;
    return args.length === length && !!script && (['test', 'typecheck'].includes(script) || script.startsWith('test:'));
  }
  if (executable === 'node') return args[0] === '--test' && args.slice(1).every(arg => !arg.startsWith('-'));
  const recipes: Record<string, string> = {
    tsc: '--noEmit', npx: 'tsc --noEmit', pytest: '', python: '-m pytest', python3: '-m pytest',
    cargo: 'test', go: 'test ./...', dotnet: 'test',
  };
  return Object.hasOwn(recipes, executable) && args.join(' ') === recipes[executable];
}

async function fileHash(ctx: ToolContext, path: string) {
  const abs = resolve(ctx.cwd, path);
  if (resolveInside(ctx.cwd, path) !== abs) throw new Error('Unsafe candidate path');
  const before = lstatSync(abs, { bigint: true, throwIfNoEntry: false });
  if (!before) return undefined;
  if (!before.isFile() || before.nlink !== 1n) throw new Error('Unsafe candidate file');
  const hash = digest(await checkedRead(ctx, abs));
  const after = lstatSync(abs, { bigint: true });
  if (before.dev !== after.dev || before.ino !== after.ino || before.ctimeNs !== after.ctimeNs
    || before.mtimeNs !== after.mtimeNs || before.size !== after.size) throw new Error('Candidate changed during read');
  return hash;
}

export class CompletionEvidence {
  readonly #ctx: ToolContext;
  readonly #excluded: string[];
  readonly #observed = new Set<string>();
  readonly #unknownBaseline = new Set<string>();
  #unsafe = false;
  #baseline?: Map<string, string>;
  #latest?: VerificationRecord;
  #completed = 0;

  private constructor(ctx: ToolContext, excluded: string[]) {
    this.#ctx = ctx;
    this.#excluded = excluded.map(directory => resolve(directory));
  }

  static async start(ctx: ToolContext, excludedDirectories: string[] = []) {
    const evidence = new CompletionEvidence(ctx, excludedDirectories);
    evidence.#baseline = await evidence.#snapshot();
    return evidence;
  }

  observeChanges(changes: readonly FileChange[]) {
    for (const { path, kind } of changes) {
      try {
        const abs = resolveInside(this.#ctx.cwd, path);
        if (abs !== resolve(this.#ctx.cwd, path)) throw new Error('Unsafe change path');
        const label = relativeLabel(this.#ctx.cwd, abs);
        if (!this.#observed.has(label) && !this.#baseline?.has(label) && kind !== 'added') this.#unknownBaseline.add(label);
        this.#observed.add(label);
      } catch {
        this.#unsafe = true;
      }
    }
  }

  async #snapshot(signal = this.#ctx.signal) {
    try {
      if (this.#unsafe) return undefined;
      const { cwd } = this.#ctx;
      const files = await listProjectFiles(cwd, signal, this.#excluded);
      if (files.length >= projectFileLimit) return undefined;
      const paths = new Set([...files, ...(this.#baseline?.keys() ?? []), ...this.#observed]);
      const hashes = new Map<string, string>();
      for (const path of paths) {
        const abs = resolve(cwd, path);
        const excluded = this.#excluded.some(directory => {
          const local = relative(directory, abs);
          return !isAbsolute(local) && local.split(sep)[0] !== '..';
        });
        if (excluded || isSensitivePath(path, cwd, false)) {
          if (this.#observed.has(path)) return undefined;
          continue;
        }
        const hash = await fileHash({ ...this.#ctx, signal }, path);
        if (hash !== undefined) hashes.set(path, hash);
      }
      return hashes;
    } catch {
      // A partial inventory cannot prove that the candidate stayed the same.
      return undefined;
    }
  }

  async candidate(): Promise<Candidate | undefined> {
    const baseline = this.#baseline;
    if (!baseline) return undefined;
    const current = await this.#snapshot(this.#ctx.signal.aborted ? new AbortController().signal : this.#ctx.signal);
    if (!current) return undefined;
    const paths = new Set([...baseline.keys(), ...current.keys(), ...this.#observed]);
    // Previously ignored edits or deletions have no baseline; count those paths conservatively.
    const changes = [...paths].sort((a, b) => {
      if (a === b) return 0;
      return a < b ? -1 : 1;
    }).filter(path => baseline.get(path) !== current.get(path) || this.#unknownBaseline.has(path))
      .map(path => [path, current.get(path) ?? null]);
    return { hash: digest(JSON.stringify(changes)), changed: changes.length > 0 };
  }

  async begin(command: string): Promise<Attempt | undefined> {
    try {
      if (!isCheck(command, this.#ctx.cwd) || this.#ctx.signal.aborted) return undefined;
      const candidate = await this.candidate();
      if (!candidate) {
        this.#completed++;
        this.#latest = undefined;
      }
      return candidate && { command, hash: candidate.hash };
    } catch {
      return undefined;
    }
  }

  async finish(attempt: Attempt, exitCode: number): Promise<VerificationRecord> {
    const at = new Date().toISOString();
    const completed = ++this.#completed;
    const current = await this.candidate();
    const record = { command: attempt.command, exitCode, candidateHash: attempt.hash, at,
      candidateUnchanged: current?.hash === attempt.hash };
    if (completed === this.#completed) this.#latest = record;
    return record;
  }

  async status(): Promise<Status | undefined> {
    const current = await this.candidate();
    if (!current) return { status: 'unverified' };
    if (!current.changed) return undefined;
    const latest = this.#latest;
    let status: VerificationStatus = 'unverified';
    if (latest) {
      status = 'stale';
      if (latest.candidateUnchanged && latest.candidateHash === current.hash) {
        status = latest.exitCode === 0 ? 'verified' : 'failed';
      }
    }
    return { status, candidateHash: current.hash };
  }
}

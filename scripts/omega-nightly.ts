import { omegaDurableTaskScheduleDueState } from '@future-agi/omega-core';
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { safePath } from '../src/safe-path.ts';

function launch(args: string[]) {
  const child = spawnSync(process.execPath, args, { stdio: 'inherit' });
  if (child.error) throw child.error;
  return child.status ?? 1;
}

function options(argv: string[], root: string) {
  const { values } = parseArgs({ args: argv, options: {
    at: { type: 'string', default: '22:00' },
    'run-dir': { type: 'string', default: 'runs/nightly' },
    minutes: { type: 'string' },
    'dry-run': { type: 'boolean' }, 'print-timer': { type: 'boolean' },
  } });
  const at = values.at;
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(at)) throw new RangeError('Expected --at HH:MM');
  const minutes = Number(values.minutes ?? 360);
  if (!(minutes > 0 && Number.isFinite(minutes * 60_000))) throw new RangeError('Invalid --minutes');
  const dir = values['run-dir'].replace(/[/\\]+$/, '');
  if (/[\x00-\x1f]/.test(dir) || /(^|[/\\])\.$/.test(dir)) throw new RangeError('Invalid --run-dir');
  safePath(root, dir);
  return { at, minutes, dir, explicit: values.minutes !== undefined, timer: values['print-timer'], dry: values['dry-run'] };
}

function timer({ at, dir, minutes, explicit }: ReturnType<typeof options>, print: (line: string) => void) {
  if (!/^[\w./-]+$/.test(dir)) throw new RangeError('Use a simple relative path for timer entries');
  const cmd = `node scripts/omega-nightly.ts --at ${at} --run-dir ${dir}` + (explicit ? ` --minutes ${minutes}` : '');
  print(`schtasks /Create /SC MINUTE /MO 15 /TN FlakeLedger /TR "cmd.exe /d /c cd /d C:\\path\\to\\FlakeLedger && ${cmd}"`);
  print(`*/15 * * * * cd /path/to/FlakeLedger && ${cmd}`);
  return 0;
}

function revision(path: string) {
  const file = safePath(path, 'manifest.json');
  if (!existsSync(file)) return undefined;
  const manifest = JSON.parse(readFileSync(file, 'utf8'));
  return manifest.baseCommit ?? manifest.commit;
}

function target(root: string, requested: string, getHead: () => string) {
  const baseCommit = revision(safePath(root, requested));
  const head = baseCommit ? getHead() : undefined;
  const changed = head && head !== baseCommit;
  const dir = changed ? `${requested}-${head.slice(0, 8)}` : requested;
  const path = safePath(root, dir);
  const resume = existsSync(safePath(path, 'manifest.json'));
  if (changed && resume && revision(path) !== head) throw new Error('Revision directory conflict');
  return { path, dir, resume, rollover: changed ? { requested, baseCommit, head } : undefined };
}

function schedule(now: Date, at: string) {
  const local = (offset: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset,
    Number(at.slice(0, 2)), Number(at.slice(3)));
  const day = now >= local(0) ? 0 : -1;
  const slot = local(day);
  const expired = now.getTime() - slot.getTime() > 6 * 60 * 60_000;
  // Use calendar neighbors rather than assuming 24 hours across DST transitions.
  function decide(claimed: boolean) {
    const start = expired || claimed ? day : day - 1;
    const anchor = local(start);
    return omegaDurableTaskScheduleDueState({
      scheduleId: 'nightly', taskId: 'flakeledger', cadence: 'daily',
      lastRunAt: anchor.toISOString(), intervalMs: local(start + 1).getTime() - anchor.getTime(),
    }, now.toISOString());
  }
  return { slot: slot.toISOString(), decide };
}

function history(file: string) {
  const text = existsSync(file) ? readFileSync(file, 'utf8') : '';
  const separator = text && !text.endsWith('\n') ? '\n' : '';
  for (const line of text.split('\n').reverse()) {
    if (!line) continue;
    try {
      const record = JSON.parse(line);
      if (typeof record?.due === 'boolean') return { separator, claimedSlot: record.claimedSlot };
    } catch { /* Preserve torn records and look back for the last complete decision. */ }
  }
  return { separator, claimedSlot: undefined };
}

function claim(folder: string, file: string) {
  mkdirSync(folder, { recursive: true });
  try {
    writeFileSync(file, '', { flag: 'wx' });
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false;
    throw error;
  }
}

export function nightly(argv: string[], {
  now = new Date(), root = process.cwd(), run = launch, print = console.log,
  getHead = () => execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(),
} = {}) {
  const config = options(argv, root);
  if (config.timer) return timer(config, print);
  const { at, dry, minutes, explicit } = config;
  const { path, dir, resume, rollover } = target(root, config.dir, getHead);
  const args = ['bin/flakeledger.ts', resume ? 'resume' : 'run', '--run-dir', dir];
  if (!resume || explicit) args.push('--minutes', String(minutes));

  const { slot, decide } = schedule(now, at);
  const file = safePath(path, 'omega-schedule.jsonl');
  const previous = history(file);
  const folder = safePath(root, `${config.dir}.claims`);
  const marker = safePath(folder, `${slot.replaceAll(':', '-')}.claim`);
  const claimed = previous.claimedSlot === slot || existsSync(marker);
  const decision = decide(claimed);
  print(JSON.stringify(decision));
  if (dry) {
    print(['node', ...args].map(arg => /^[\w./:-]+$/.test(arg) ? arg : JSON.stringify(arg)).join(' '));
    return 0;
  }

  mkdirSync(path, { recursive: true });
  const acquired = decision.due && claim(folder, marker);
  appendFileSync(file, previous.separator + JSON.stringify({ ...decision, at, dir, rollover, acquired,
    claimedSlot: claimed || decision.due ? slot : previous.claimedSlot,
  }) + '\n');
  return acquired ? run(args) : 0;
}

if (import.meta.main) process.exitCode = nightly(process.argv.slice(2));

import { realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute } from 'node:path';
import { safePath } from './safe-path.ts';
import { parseArgs } from 'node:util';
import { diagnostic } from './ledger.ts';
import { chaosPoints } from './chaos.ts';
import { buildReport } from './report.ts';
import { RunLockedError } from './run-lock.ts';
import pkg from '../package.json' with { type: 'json' };

const help = `Usage: flakeledger [--help | --version]
  run --run-dir runs/<id> --minutes N [--max-seed N] [--slice-seeds N] [--no-fix] [--publish | --no-publish] [--chaos-kill-at <point>] [--chaos-kill-after N]
  resume --run-dir runs/<id> [--minutes N] [--max-seed N] [--slice-seeds N] [--no-fix] [--publish | --no-publish] [--chaos-kill-at <point>] [--chaos-kill-after N]
  report --run-dir runs/<id>
  redteam [--out runs/redteam.json]
Resume defaults to the original duration and seed limit. Each invocation has its own time budget.
--slice-seeds sets the maximum new seeds per Hunter batch (default 20).
--publish explicitly enables draft PRs for this invocation only (default --no-publish).
--no-fix runs a Hunter-only shift without launching Tirion.
Recovery testing only: --chaos-kill-at selects ${chaosPoints.join(' or ')} (default ${chaosPoints[0]}).
--chaos-kill-after N selects the Nth occurrence of the selected point (default 1). Omit both to run normally.

Planned commands (not yet implemented):
  chaos, doctor, verify-run`;

async function execute(command: string, args: string[]) {
  try {
    const cwd = realpathSync(process.cwd());
    if (command === 'redteam') {
      const { values } = parseArgs({ args, options: { out: { type: 'string' } } });
      const { runRedteam } = await import('./redteam.ts');
      const report = runRedteam(safePath(cwd, values.out ?? 'runs/redteam.json'));
      console.log(report.summary);
      return report.ok ? 0 : 1;
    }
    const { values } = parseArgs({ args, options: {
      'run-dir': { type: 'string' }, minutes: { type: 'string' }, 'max-seed': { type: 'string' },
      publish: { type: 'boolean' }, 'no-publish': { type: 'boolean' },
      'no-fix': { type: 'boolean' }, 'slice-seeds': { type: 'string' },
      'chaos-kill-at': { type: 'string' }, 'chaos-kill-after': { type: 'string' },
    } });
    const input = values['run-dir'];
    if (!input || /[\x00-\x1f]/.test(input)) throw new RangeError('Missing or invalid --run-dir');
    const tempRun = process.env.FLAKELEDGER_ALLOW_ABSOLUTE_RUNDIR === '1' && isAbsolute(input);
    const runDir = safePath(tempRun ? realpathSync(tmpdir()) : cwd, input);
    if (values.publish && values['no-publish']) throw new RangeError('Conflicting publish options');
    if (command === 'report') {
      if (Object.keys(values).some(key => key !== 'run-dir')) {
        throw new RangeError('report accepts only --run-dir');
      }
      console.log(buildReport(runDir));
    } else {
      // Reporting must not require the current fixture inventory or runner.
      const { runShift } = await import('./shift.ts');
      const minutes = values.minutes === undefined ? undefined : Number(values.minutes);
      const maxSeed = values['max-seed'] === undefined ? undefined : Number(values['max-seed']);
      const sliceSeeds = values['slice-seeds'] === undefined ? undefined : Number(values['slice-seeds']);
      const chaosKillAfter = values['chaos-kill-after'] === undefined ? undefined : Number(values['chaos-kill-after']);
      await runShift({ runDir, publish: values.publish, minutes, maxSeed, sliceSeeds, noFix: values['no-fix'], model: process.env.FLAKELEDGER_MODEL || 'echo',
        chaosKillAfter, chaosKillAt: values['chaos-kill-at'], resume: command === 'resume' });
    }
    return 0;
  } catch (error) {
    console.error(diagnostic(error));
    if (error instanceof RunLockedError) return 3;
    return error instanceof RangeError || error instanceof TypeError ? 2 : 1;
  }
}

export function main(argv: readonly string[]): number | Promise<number> {
  const [command = '--help'] = argv;
  if (argv.length > 1 && (command === '--help' || command === '--version')) {
    console.error(diagnostic(`${command} does not accept extra arguments.`));
    return 2;
  }
  switch (command) {
    case 'run':
    case 'resume':
    case 'report':
    case 'redteam':
      return execute(command, argv.slice(1));
    case '--version':
      console.log(pkg.version);
      return 0;
    case '--help':
      console.log(help);
      return 0;
    default:
      console.error(diagnostic(`Unknown command: ${command}. See --help.`));
      return 2;
  }
}

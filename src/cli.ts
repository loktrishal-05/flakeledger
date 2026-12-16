import { parseArgs } from 'node:util';
import { buildReport } from './report.ts';
import { RunLockedError } from './run-lock.ts';
import pkg from '../package.json' with { type: 'json' };

const help = `Usage: flakeledger [--help | --version]
  run --run-dir runs/<id> --minutes N [--max-seed N]
  resume --run-dir runs/<id> [--minutes N] [--max-seed N]
  report --run-dir runs/<id>
Resume defaults to the original duration and seed limit. Each invocation has its own time budget.

Planned commands (not yet implemented):
  chaos, redteam, doctor, verify-run`;

async function execute(command: string, args: string[]) {
  try {
    const { values } = parseArgs({ args, options: {
      'run-dir': { type: 'string' }, minutes: { type: 'string' }, 'max-seed': { type: 'string' },
    } });
    const runDir = values['run-dir'];
    if (!runDir) throw new RangeError('Missing --run-dir');
    if (command === 'report') {
      if (values.minutes !== undefined || values['max-seed'] !== undefined) {
        throw new RangeError('report accepts only --run-dir');
      }
      console.log(buildReport(runDir));
    } else {
      // Reporting must not require the current fixture inventory or runner.
      const { runShift } = await import('./shift.ts');
      const minutes = values.minutes === undefined ? undefined : Number(values.minutes);
      const maxSeed = values['max-seed'] === undefined ? undefined : Number(values['max-seed']);
      await runShift({ runDir, minutes, maxSeed, resume: command === 'resume' });
    }
    return 0;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    if (error instanceof RunLockedError) return 3;
    return error instanceof RangeError || error instanceof TypeError ? 2 : 1;
  }
}

export function main(argv: readonly string[]): number | Promise<number> {
  const [command = '--help'] = argv;
  if (argv.length > 1 && (command === '--help' || command === '--version')) {
    console.error(`${command} does not accept extra arguments.`);
    return 2;
  }
  switch (command) {
    case 'run':
    case 'resume':
    case 'report':
      return execute(command, argv.slice(1));
    case '--version':
      console.log(pkg.version);
      return 0;
    case '--help':
      console.log(help);
      return 0;
    default:
      console.error(`Unknown command: ${command}. See --help.`);
      return 2;
  }
}

import pkg from '../package.json' with { type: 'json' };

const help = `Usage: flakeledger [--help | --version]
Use either flag on its own.

Planned commands (not yet implemented):
  run, resume, report, chaos, redteam, doctor, verify-run`;

export function main(argv: readonly string[]): number {
  const [command = '--help'] = argv;
  if (argv.length > 1 && (command === '--help' || command === '--version')) {
    console.error(`${command} does not accept extra arguments.`);
    return 2;
  }
  switch (command) {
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

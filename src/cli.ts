import pkg from '../package.json' with { type: 'json' };

const help = `Usage: flakeledger [--help | --version]

Planned commands (not yet implemented):
  run, resume, report, chaos, redteam, doctor, verify-run`;

export function main(argv: readonly string[]): number {
  const [command = '--help'] = argv;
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

if (import.meta.main) {
  process.exitCode = main(process.argv.slice(2));
}

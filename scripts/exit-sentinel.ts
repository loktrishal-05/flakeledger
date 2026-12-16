import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Preload only in recovery probes. A normal exit (including process.exit) leaves evidence.
const dir = process.argv[process.argv.indexOf('--run-dir') + 1]!;
process.on('exit', () => writeFileSync(join(dir, '.exit-marker'), 'exit\n'));

import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';

const sources = new Map<string, string>();
for (const entry of readdirSync('src', { recursive: true, withFileTypes: true })) {
  if (!entry.isFile()) continue;
  const path = join(entry.parentPath, entry.name);
  sources.set(relative('.', path).split(sep).join('/'), readFileSync(path, 'utf8'));
}

// bin/flakeledger.ts delegates to cli.ts. Include its eager imports and only
// the lazy branches for run, resume, verify-run (including --online) and report.
const lazy = new Set(['./run-data.ts', './fixer.ts', './verify-run.ts', './publisher.ts', './shift.ts']);
const reached = new Set(['src/cli.ts']);
const edges = /(?:^\s*(?:import|export)\s+(?:(?:type\s+)?[^;'"]*?\sfrom\s+)?|\bimport\(\s*)['"](\.[^'"]+)['"]/gm;
for (const path of reached) {
  const source = sources.get(path);
  if (source === undefined) throw new Error(`Missing module: ${path}`);
  for (const [edge, spec] of source.matchAll(edges)) {
    if (!spec || (path === 'src/cli.ts' && edge.startsWith('import(') && !lazy.has(spec))) continue;
    const target = join(dirname(path), spec).split(sep).join('/');
    if (!target.startsWith('src/')) continue;
    const area = (file: string) => /^src\/(agent|tui)\//.exec(file)?.[1];
    if (area(target) && area(path) !== area(target)) console.error(`Boundary import: ${path} -> ${target}`);
    reached.add(target);
  }
}

const counts = { 'Night shift': 0, 'Built-in agent': 0, TUI: 0, 'Shared/other': 0 };
for (const [path, source] of sources) {
  const area = path.startsWith('src/agent/') ? 'Built-in agent' : path.startsWith('src/tui/') ? 'TUI'
    : reached.has(path) ? 'Night shift' : 'Shared/other';
  counts[area] += source.split('\n').filter(line => line.trim()).length;
}
console.log('| Area | Non-blank lines |\n| --- | ---: |');
for (const [area, lines] of Object.entries(counts)) console.log(`| ${area} | ${lines} |`);

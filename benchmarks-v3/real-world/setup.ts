// Set up one candidate from candidates.json as RULES.md says: the commit before the fix, without history.
// node benchmarks-v3/real-world/setup.ts <index from 1> <work folder>
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const { candidates } = JSON.parse(readFileSync(join(import.meta.dirname, 'candidates.json'), 'utf8'));
const item = candidates[Number(process.argv[2]) - 1], work = resolve(process.argv[3]!);
const dir = join(work, String(process.argv[2]).padStart(2, '0'));
if (existsSync(dir)) throw new Error('Already set up');
mkdirSync(join(dir, 'unpack'), { recursive: true });
writeFileSync(join(dir, 'source.tar.gz'), execFileSync('gh', ['api', `repos/${item.repository}/tarball/${item.base}`], { maxBuffer: 1 << 30 }));
// Links and names Windows cannot create are skipped with a warning.
spawnSync('tar', ['-xzf', 'source.tar.gz', '-C', 'unpack'], { cwd: dir, stdio: 'ignore' });
const repo = join(dir, 'repo');
renameSync(join(dir, 'unpack', readdirSync(join(dir, 'unpack'))[0]!), repo);
rmSync(join(dir, 'source.tar.gz'));
if (!existsSync(join(repo, item.file))) throw new Error(`Missing test file: ${item.file}`);

const started = Date.now();
const run = (command: string, ...args: string[]) => {
  const left = 600_000 - (Date.now() - started);
  const { status, stdout, stderr } = spawnSync(`${command} ${args.join(' ')}`, { cwd: repo, shell: true, encoding: 'utf8', timeout: Math.max(1, left), maxBuffer: 1 << 28,
    env: { ...process.env, CI: '1', HUSKY: '0', COREPACK_ENABLE_DOWNLOAD_PROMPT: '0', PUPPETEER_SKIP_DOWNLOAD: '1', PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD: '1' } });
  console.log(`$ ${command} ${args.join(' ')}: exit ${status ?? 'timeout'} after ${Math.round((Date.now() - started) / 1000)} s`);
  if (status) throw new Error((stdout + stderr).trim().split('\n').slice(-15).join('\n'));
  if (status === null) throw new Error('Not installed within 10 minutes');
};
if (item.file.endsWith('.py')) {
  // The nearest Python project above the test file.
  let root = dirname(join(repo, item.file));
  while (root !== repo && !['pyproject.toml', 'setup.py'].some(name => existsSync(join(root, name)))) root = dirname(root);
  console.log(`python project: ${root.slice(repo.length) || '/'}`);
} else {
  const manager = existsSync(join(repo, 'pnpm-lock.yaml')) ? 'pnpm' : existsSync(join(repo, 'yarn.lock')) ? 'yarn' : existsSync(join(repo, 'package-lock.json')) ? 'npm' : undefined;
  if (!manager) throw new Error('No npm, pnpm or yarn lock file');
  if (manager === 'npm') run('npm', 'ci', '--ignore-scripts', '--no-audit', '--no-fund');
  else if (manager === 'pnpm') run('corepack', 'pnpm', 'install', '--frozen-lockfile', '--ignore-scripts');
  else if (existsSync(join(repo, '.yarnrc.yml'))) run('corepack', 'yarn', 'install', '--immutable', '--mode=skip-build');
  else run('corepack', 'yarn', 'install', '--frozen-lockfile', '--ignore-scripts');
}
console.log(`ready: ${item.repository} ${item.file}`);

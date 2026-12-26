// Set up one candidate from candidates.json as RULES.md says, then hunt its one test file. No login or secret is needed.
// node benchmarks-v3/real-world/setup.ts <index from 1> <work folder> [--no-hunt]
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, join, relative, resolve } from 'node:path';
import { classify } from '../../src/classify.ts';
import { readAttempts } from '../../src/run-data.ts';

const index = Number(process.argv[2]), work = resolve(process.argv[3]!), here = resolve(import.meta.dirname, '../..');
const item = JSON.parse(readFileSync(join(import.meta.dirname, 'candidates.json'), 'utf8')).candidates[index - 1];
if (!item) throw new Error('No such candidate');
const name = String(index).padStart(2, '0'), dir = join(work, name), repo = join(dir, 'repo');
if (existsSync(dir)) throw new Error('Already set up');
mkdirSync(join(dir, 'unpack'), { recursive: true });
const finish = (result: string, detail: object = {}) => {
  const row = { index, repository: item.repository, file: item.file, base: item.base, result, ...detail };
  writeFileSync(join(dir, 'result.json'), `${JSON.stringify(row, null, 2)}\n`);
  console.log(JSON.stringify(row, null, 2));
  process.exit(0);
};
if (/x$/.test(item.file)) finish('not set up', { reason: 'FlakeLedger does not take .tsx tests: its guards cannot read JSX text reliably' });
const started = Date.now();
const env: NodeJS.ProcessEnv = { ...process.env, CI: '1', HUSKY: '0', COREPACK_ENABLE_DOWNLOAD_PROMPT: '0', PUPPETEER_SKIP_DOWNLOAD: '1', PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD: '1' };
// Other people's code runs below: it must not see a token.
for (const key of Object.keys(env)) if (/TOKEN|SECRET|PASSWORD|_KEY$/i.test(key)) delete env[key];
const run = (cwd: string, command: string) => {
  const { status, stdout, stderr } = spawnSync(command, { cwd, shell: true, encoding: 'utf8', timeout: Math.max(1, 600_000 - (Date.now() - started)), maxBuffer: 1 << 28, env });
  console.log(`$ ${command}: exit ${status ?? 'timeout'} after ${Math.round((Date.now() - started) / 1000)} s`);
  if (status === null) finish('not set up', { reason: 'Not installed within 10 minutes', command });
  if (status) finish('not set up', { reason: 'Install failed', command, tail: `${stdout}${stderr}`.trim().split('\n').slice(-12).join('\n').slice(-2000) });
};

writeFileSync(join(dir, 'source.tar.gz'), execFileSync('gh', ['api', `repos/${item.repository}/tarball/${item.base}`], { maxBuffer: 1 << 30 }));
spawnSync('tar', ['-xzf', 'source.tar.gz', '-C', 'unpack'], { cwd: dir, stdio: 'ignore' });
renameSync(join(dir, 'unpack', readdirSync(join(dir, 'unpack'))[0]!), repo);
rmSync(join(dir, 'source.tar.gz'));
const test = join(repo, item.file);
if (!existsSync(test)) finish('not set up', { reason: 'The test file could not be unpacked on Windows' });
/** Folders from the test file up to the repository. */
const above: string[] = [];
for (let at = dirname(test); ; at = dirname(at)) { above.push(at); if (at === repo) break; }

let framework: string | undefined, roots: string[];
if (item.file.endsWith('.py')) {
  framework = 'pytest';
  const root = above.find(at => ['pyproject.toml', 'setup.py'].some(file => existsSync(join(at, file)))) ?? repo;
  roots = [...new Set([root, repo])];
  const venv = join(dir, 'venv');
  env.VIRTUAL_ENV = env.UV_PROJECT_ENVIRONMENT = venv;
  const path = Object.keys(env).find(key => key.toUpperCase() === 'PATH')!;
  env[path] = `${join(venv, process.platform === 'win32' ? 'Scripts' : 'bin')}${delimiter}${env[path]}`;
  if (existsSync(join(root, 'uv.lock')) || existsSync(join(repo, 'uv.lock'))) run(root, 'uv sync --frozen --all-groups');
  else {
    run(root, `uv venv "${venv}"`);
    const settings = existsSync(join(root, 'pyproject.toml')) ? readFileSync(join(root, 'pyproject.toml'), 'utf8') : '';
    const extras = ['test', 'tests', 'testing', 'dev'].filter(extra => new RegExp(`^${extra}\\s*=\\s*\\[`, 'm').test(settings.split('[project.optional-dependencies]')[1]?.split(/^\[/m)[0] ?? ''));
    run(root, `uv pip install -e ".${extras.length ? `[${extras}]` : ''}"`);
    for (const file of ['requirements-dev.txt', 'requirements-test.txt', 'requirements/test.txt', 'requirements/dev.txt', 'dev-requirements.txt', 'test-requirements.txt']) {
      if (existsSync(join(root, file))) run(root, `uv pip install -r ${file}`);
    }
  }
  if (spawnSync('python', ['-c', 'import pytest'], { env, shell: true }).status) run(root, 'uv pip install pytest');
} else {
  if (existsSync(join(repo, 'pnpm-lock.yaml'))) run(repo, 'corepack pnpm install --frozen-lockfile --ignore-scripts');
  else if (existsSync(join(repo, 'yarn.lock'))) run(repo, existsSync(join(repo, '.yarnrc.yml')) ? 'corepack yarn install --immutable --mode=skip-build' : 'corepack yarn install --frozen-lockfile --ignore-scripts');
  else if (existsSync(join(repo, 'package-lock.json'))) run(repo, 'npm ci --ignore-scripts --no-audit --no-fund');
  else if (existsSync(join(repo, 'bun.lock')) || existsSync(join(repo, 'bun.lockb'))) finish('not set up', { reason: 'Bun project' });
  else finish('not set up', { reason: 'No npm, pnpm or yarn lock file' });
  const text = readFileSync(test, 'utf8');
  const has = (tool: string) => above.some(at => existsSync(join(at, 'node_modules', tool)));
  framework = /from ['"]node:test['"]|require\(['"]node:test['"]\)/.test(text) ? 'node' : has('vitest') && !/@jest\/globals|\bjest\./.test(text) ? 'vitest' : has('jest') ? 'jest' : undefined;
  if (!framework) finish('not set up', { reason: 'The test does not use Vitest, Jest or node:test' });
  roots = [...new Set([above.find(at => existsSync(join(at, 'package.json'))) ?? repo, repo])];
}
if (process.argv.includes('--no-hunt')) finish('ready', { framework, roots: roots.map(root => relative(repo, root) || '.') });

// A test in a monorepo may need its package's folder or the whole repository. The first one where the file runs is used.
const cli = (...args: string[]) => spawnSync(process.execPath, ['bin/flakeledger.ts', ...args], { cwd: here, encoding: 'utf8', env, maxBuffer: 1 << 28 });
let last = '';
for (const root of roots) {
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=setup', '-c', 'user.email=setup@localhost', '-c', 'core.longpaths=true', '-c', 'core.autocrlf=false', ...args], { cwd: root, stdio: 'ignore' });
  rmSync(join(repo, '.git'), { recursive: true, force: true });
  rmSync(join(roots[0]!, '.git'), { recursive: true, force: true });
  writeFileSync(join(root, 'flakeledger.json'), JSON.stringify({ tests: [relative(root, test).replaceAll('\\', '/')], allowedEdit: 'test-and-imports', framework, timeoutSec: 120 }, null, 2));
  git('init', '-q');
  writeFileSync(join(root, '.git/info/exclude'), 'node_modules\n.flakeledger\n__pycache__\n');
  git('add', '-A');
  git('commit', '-qm', 'Snapshot before the fix');
  const hunt = (id: string, minutes: number, seeds: number) => {
    const { status, stdout, stderr } = cli('run', '--run-dir', `runs/${id}`, '--repo', root, '--minutes', String(minutes), '--max-seed', String(seeds), '--no-fix', '--no-publish');
    last = `${stdout}${stderr}`.slice(-1500);
    if (status) return;
    const rows = readAttempts(join(here, 'runs', id));
    const count = (outcome: string) => rows.filter(row => row.outcome === outcome).length;
    const errors = rows.filter(row => row.outcome === 'error');
    if (errors.length) last = String(errors[0]!.outputTail).slice(-1500);
    return { pass: count('pass'), fail: count('fail'), error: errors.length, verdict: classify(rows)[0]?.verdict };
  };
  const probe = hunt(`real-world-${name}-probe-${roots.indexOf(root)}`, 5, 1);
  if (!probe || probe.error) continue;
  const id = `real-world-${name}`, found = hunt(id, 20, 40);
  if (!found) continue;
  cpSync(join(here, 'runs', id), join(dir, 'run'), { recursive: true });
  const { pass, fail } = found;
  finish(pass && fail ? 'reproduced' : fail ? 'always fails' : pass ? 'not reproduced' : 'not set up', { framework, root: relative(repo, root) || '.', ...found, ...(!pass && !fail && { reason: 'The test file did not run', tail: last }) });
}
finish('not set up', { framework, reason: 'The test file did not run', tail: last });

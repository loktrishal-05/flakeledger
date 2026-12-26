import { closeSync, existsSync, mkdtempSync, openSync, readFileSync, readdirSync, realpathSync, rmdirSync, rmSync, writeFileSync, type Dirent } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, delimiter, dirname, join, resolve } from 'node:path';

const windows = process.platform === 'win32';
// One folder can have several names: Windows short names (JOHNSM~1), or /tmp on macOS.
const real = (path: string) => { try { return realpathSync.native(path); } catch { return resolve(path); } };
const same = (path: string) => windows ? resolve(path).toLowerCase() : resolve(path);
const within = (path: string, dir: string) => `${same(path)}/`.replaceAll('\\', '/').startsWith(`${same(dir)}/`.replaceAll('\\', '/'));

// The sandbox does not start if it is given a link, or on Windows a path that cannot be opened, such as the registry
// files in a home folder. Commands cannot read the second kind either, and a link's target is listed under its own name.
function closed(path: string, entry: Dirent) {
  if (!entry.isDirectory() && !entry.isFile()) return true;
  try {
    if (entry.isDirectory()) readdirSync(path);
    else closeSync(openSync(path, 'r'));
    return false;
  } catch { return true; }
}

/** Everything in `top` except the paths that must stay readable and the folders that lead to them. */
export function neighbours(top: string, keep: string[]): string[] {
  let entries;
  try { entries = readdirSync(top, { withFileTypes: true }); } catch { return []; }
  return entries.flatMap(entry => {
    const path = join(top, entry.name);
    if (keep.some(k => within(path, k))) return [];
    if (keep.some(k => within(k, path))) return neighbours(path, keep);
    // The setting takes globs, so a special character in a real name becomes "any one character".
    if (closed(path, entry)) return [];
    // The bare folder name is enough: the sandbox refuses everything below it, without listing it first.
    return [path.replaceAll('\\', '/').replace(/[*?[\]{}]/g, '?')];
  });
}

// Windows accepts a sandbox request of at most 32,766 characters. Tirion's own part was measured at about 4,200, plus one
// line for each folder it ever worked in (see pastWorkspaces). The rest is room for the limits, with some to spare.
const windowsRoom = 32_766 - 7_000;
/** What a path takes in the request: its backslashes are doubled, and it is quoted and followed by a comma. */
const cost = (path: string) => path.length + (path.match(/[\\/]/g)?.length ?? 0) + 3;
const personal = /chrome|edge|brave|firefox|mozilla|opera|vivaldi|credential|vault|password|bitwarden|keepass|dashlane|slack|discord|telegram|signal|whatsapp|outlook|thunderbird|claude|codex|cursor|github|docker|postman/i;

/** Most important first: closest to the top, then applications that hold sign-ins, then other folders, then files. */
export function fit(patterns: string[], budget = windows ? windowsRoom : Infinity) {
  const rank = (path: string) => path.split('/').length * 4 + (personal.test(path.split('/').at(-1)!) ? 0 : /\.\w+$/.test(path) ? 2 : 1);
  const blocked: string[] = [];
  for (const path of [...patterns].sort((a, b) => rank(a) - rank(b))) {
    if ((budget -= cost(path)) < 0) break;
    blocked.push(path);
  }
  return { patterns: blocked, omitted: patterns.length - blocked.length };
}

/** Outside Windows, Tirion silently ignores a full path here: it must be relative to the home folder. Nothing outside it can be listed. */
export function spelled(patterns: string[], home: string, platform = process.platform) {
  if (platform === 'win32') return patterns;
  const prefix = `${home.replaceAll('\\', '/').replace(/[*?[\]{}]/g, '?')}/`;
  return patterns.filter(path => path.startsWith(prefix)).map(path => path.slice(prefix.length));
}

/** Tools on PATH and the system's own folders must stay readable, or no test could run. */
export function toolFolders(env = process.env) {
  const path = Object.entries(env).find(([name]) => name.toUpperCase() === 'PATH')?.[1] ?? '';
  return [dirname(process.execPath), ...path.split(delimiter).filter(Boolean)].flatMap(dir => {
    // A Python environment is its whole folder, plus the Python it was made from.
    const environment = join(dirname(dir), 'pyvenv.cfg');
    if (existsSync(environment)) {
      const base = /^home\s*=\s*(.+?)\s*$/m.exec(readFileSync(environment, 'utf8'))?.[1];
      return [dirname(dir), ...(base ? [base, ...(basename(base) === 'bin' ? [join(dirname(base), 'lib')] : [])] : [])];
    }
    return basename(dir) === 'bin' ? [dir, join(dirname(dir), 'lib')] : [dir];
  });
}

export function settingsFile(env = process.env, home = homedir()) {
  if (env.TIRION_SETTINGS_PATH) return env.TIRION_SETTINGS_PATH;
  const roots = env.TIRION_HOME ? [env.TIRION_HOME] : windows ? [join(env.LOCALAPPDATA ?? join(home, 'AppData/Local'), 'Tirion')] : [join(home, '.tirion')];
  return roots.map(root => join(root, 'config', 'user-settings.toml')).find(file => existsSync(file));
}

/** Tirion protects a browser profile folder in every folder it worked in, by one line each in every Windows sandbox request. */
export function pastWorkspaces(tirionHome: string) {
  const root = join(tirionHome, 'workspaces');
  let names: string[];
  try { names = readdirSync(root); } catch { return []; }
  return names.map(name => join(root, name, 'runtime/browser/profiles')).filter(path => existsSync(path));
}

/** Every repair is a new folder for Tirion, so those lines would add up until no command starts. Remove the empty one this run left. */
function forget(tirionHome: string, worktree: string) {
  const own = basename(worktree).toLowerCase();
  for (const path of pastWorkspaces(tirionHome)) {
    // The name is the start of the worktree's name and a hash.
    const name = /^(.+)-[0-9a-f]{32}$/.exec(basename(resolve(path, '../../..')))?.[1];
    if (name && name.length > 20 && own.startsWith(name.toLowerCase())) try { rmdirSync(path); } catch { /* It is in use or not empty. */ }
  }
}

/** Add the limits to a copy of the person's settings. Settings that already decide this are left alone. */
export function withLimits(settings: string, patterns: string[], platform = process.platform) {
  const header = /^[ \t]*\[permissions\.shell_sandbox\][ \t]*(?:#.*)?$/m;
  const code = settings.replace(/^[ \t]*#.*$/gm, '');
  if (/sensitive_read_path_patterns|macos_strict_read_roots/.test(code) || (/shell_sandbox/.test(code) && !header.test(code))) return;
  const keys = `sensitive_read_path_patterns = ${JSON.stringify(patterns)}${platform === 'darwin' ? '\nmacos_strict_read_roots = true' : ''}`;
  return header.test(settings) ? settings.replace(header, line => `${line}\n${keys}`) : `${settings.trimEnd()}\n\n[permissions.shell_sandbox]\n${keys}\n`;
}

/**
 * Keep Tirion's shell commands from reading the person's other files: their home folder and the repository's neighbours.
 * A temporary settings file is used for this one run. Returns undefined when that is not possible.
 */
export function limitReads(worktree: string, env = process.env, home = homedir(), temp = tmpdir()) {
  const source = settingsFile(env, home);
  if (!source) return;
  const repo = real(resolve(worktree).split(/[\\/]\.flakeledger[\\/]/)[0]!);
  const tools = toolFolders(env);
  // A tool can be a link into a folder elsewhere, so both its names stay readable.
  const keep = [repo, ...[temp, dirname(dirname(source)), ...tools].map(real), ...tools];
  // A repository directly under the drive or file system root has the system itself as its neighbours.
  const parent = dirname(repo);
  const top = real(home);
  const tops = dirname(parent) === parent ? [top] : [top, parent];
  const found = [...new Set(tops.flatMap(folder => neighbours(folder, keep)))];
  const tirionHome = dirname(dirname(source));
  // It counts the standard home too when another one is set.
  const homes = new Set([tirionHome, ...(env.LOCALAPPDATA ? [join(env.LOCALAPPDATA, 'Tirion')] : [])].map(real));
  const taken = [...homes].flatMap(pastWorkspaces).reduce((sum, path) => sum + cost(path), 0);
  const patterns = spelled(fit(found, windows ? windowsRoom - taken : undefined).patterns, top);
  const omitted = found.length - patterns.length;
  const settings = withLimits(readFileSync(source, 'utf8'), patterns);
  if (settings === undefined) return;
  const dir = mkdtempSync(join(tmpdir(), 'flakeledger-tirion-'));
  const path = join(dir, 'user-settings.toml');
  writeFileSync(path, settings, { mode: 0o600 });
  return { path, patterns, omitted, remove: () => { rmSync(dir, { recursive: true, force: true }); forget(tirionHome, worktree); } };
}

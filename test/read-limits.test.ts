import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { invokeTirion } from '../src/fixer.ts';
import { fit, limitReads, neighbours, pastWorkspaces, settingsFile, spelled, toolFolders, withLimits } from '../src/read-limits.ts';

function home(t: TestContext) {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'reads-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const dir of ['Documents/private', 'tools/bin', 'tools/lib', 'tools/secrets', 'code/repo/.flakeledger/worktrees/w', 'code/other', '.tirion/config', 'tmp']) {
    mkdirSync(join(root, dir), { recursive: true });
  }
  writeFileSync(join(root, 'notes.txt'), 'x');
  writeFileSync(join(root, '.tirion/config/user-settings.toml'), '[roles]\nbuild = "mine"\n');
  const slash = (path: string) => join(root, path).replaceAll('\\', '/');
  /** How the limits name a path under this home. */
  const listed = (path: string) => process.platform === 'win32' ? slash(path) : path;
  return { root, slash, listed, env: { PATH: join(root, 'tools/bin'), TIRION_HOME: join(root, '.tirion') } };
}

test('everything beside the kept paths is blocked, at each level, and nothing on the way to them', t => {
  const { root, slash } = home(t);
  const blocked = neighbours(root, ['code/repo', 'tools/bin', '.tirion', 'tmp'].map(path => join(root, path)));
  assert.deepEqual(blocked.sort(), ['Documents', 'code/other', 'notes.txt', 'tools/lib', 'tools/secrets'].map(slash).sort());
  assert.deepEqual(neighbours(join(root, 'missing'), []), []);
  // No sandbox can be given a link. Its target is listed under its own name.
  symlinkSync(join(root, 'Documents'), join(root, 'link'), 'junction');
  assert.ok(!neighbours(root, []).includes(slash('link')));
  assert.ok(neighbours(root, []).includes(slash('Documents')));
});

test('a limited run gets a private copy of the settings, and the originals stay as they were', t => {
  const { root, listed, env } = home(t);
  const original = readFileSync(join(root, '.tirion/config/user-settings.toml'), 'utf8');
  const limits = limitReads(join(root, 'code/repo/.flakeledger/worktrees/w'), env, root, join(root, 'tmp'))!;
  const copy = readFileSync(limits.path, 'utf8');
  assert.match(copy, /^\[roles\]\nbuild = "mine"$/m);
  for (const path of ['Documents', 'code/other', 'tools/secrets', 'notes.txt']) assert.ok(limits.patterns.includes(listed(path)), path);
  for (const path of ['tmp', 'code', 'code/repo', 'tools', 'tools/bin', 'tools/lib', '.tirion']) assert.ok(!limits.patterns.includes(listed(path)), path);
  assert.ok(copy.includes(JSON.stringify(listed('Documents'))));
  limits.remove();
  assert.equal(existsSync(limits.path), false);
  assert.equal(readFileSync(join(root, '.tirion/config/user-settings.toml'), 'utf8'), original);
  assert.equal(limitReads(root, { TIRION_HOME: join(root, 'none') }, root), undefined);
});

test('a folder reached through another name is still recognised', t => {
  const { root, listed, env } = home(t);
  const alias = `${root}-alias`;
  symlinkSync(root, alias, 'junction');
  t.after(() => rmSync(alias, { recursive: true, force: true }));
  const limits = limitReads(join(alias, 'code/repo/.flakeledger/worktrees/w'), { ...env, TIRION_HOME: join(alias, '.tirion') }, alias, join(alias, 'tmp'))!;
  t.after(() => limits.remove());
  for (const path of ['Documents', 'code/other']) assert.ok(limits.patterns.includes(listed(path)), path);
  for (const path of ['tmp', 'code/repo', '.tirion']) assert.ok(!limits.patterns.includes(listed(path)), path);
});

test('the temporary folder stays readable, whatever name the system gives it', t => {
  const { root, env } = home(t);
  const temp = realpathSync.native(tmpdir()).replaceAll('\\', '/');
  const limits = limitReads(join(root, 'code/repo'), env)!;
  t.after(() => limits.remove());
  assert.deepEqual(limits.patterns.filter(path => path === temp || path.startsWith(`${temp}/`)), []);
});

test('the limits join an existing table, and a choice the person already made is kept', () => {
  const joined = withLimits('[permissions.shell_sandbox] # mine\nmode = "required"\n', ['/a'], 'linux');
  assert.equal(joined, '[permissions.shell_sandbox] # mine\nsensitive_read_path_patterns = ["/a"]\nmode = "required"\n');
  assert.match(withLimits('', ['/a'], 'darwin')!, /macos_strict_read_roots = true/);
  assert.ok(withLimits('# sensitive_read_path_patterns = []\n', ['/a'], 'linux'));
  for (const own of ['[permissions.shell_sandbox]\nsensitive_read_path_patterns = [".x"]', 'permissions.shell_sandbox.mode = "off"', '[permissions]\nshell_sandbox = { mode = "off" }']) {
    assert.equal(withLimits(own, ['/a'], 'linux'), undefined, own);
  }
});

test('when Windows cannot take every path, the most personal ones go first and the rest are counted', () => {
  const all = ['C:/u/AppData/Local/Zoo', 'C:/u/AppData/Local/BraveSoftware', 'C:/u/Documents', 'C:/u/AppData/Local/a.log'];
  const { patterns, omitted } = fit(all, 60);
  assert.deepEqual(patterns, ['C:/u/Documents', 'C:/u/AppData/Local/BraveSoftware']);
  assert.equal(omitted, 2);
  assert.equal(fit(all, Infinity).omitted, 0);
});

test('outside Windows only paths in the home folder can be listed, relative to it', () => {
  assert.deepEqual(spelled(['/home/me/Documents', '/srv/other', '/home/meg'], '/home/me', 'linux'), ['Documents']);
  assert.deepEqual(spelled(['C:/u/a', 'D:/b'], 'C:/u', 'win32'), ['C:/u/a', 'D:/b']);
});

test('tools and settings are found where the person keeps them', t => {
  const { root } = home(t);
  const bin = join(root, 'tools/bin');
  assert.deepEqual(toolFolders({ Path: [bin, root].join(delimiter) }).slice(-3), [bin, join(root, 'tools/lib'), root]);
  assert.equal(settingsFile({ TIRION_SETTINGS_PATH: 'x.toml' }), 'x.toml');
});

test('Tirion starts with the temporary settings, which are gone afterwards, unless reads are left open', async t => {
  const { root } = home(t);
  const saved = { home: process.env.TIRION_HOME, open: process.env.FLAKELEDGER_TIRION_READS };
  t.after(() => {
    for (const [key, value] of [['TIRION_HOME', saved.home], ['FLAKELEDGER_TIRION_READS', saved.open]] as const) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  });
  process.env.TIRION_HOME = join(root, '.tirion');
  const work = join(root, 'code/repo/.flakeledger/worktrees/w');
  const script = join(root, 'show.mjs');
  writeFileSync(script, `import { existsSync, writeFileSync } from 'node:fs';
const path = process.env.TIRION_SETTINGS_PATH; writeFileSync('seen.json', JSON.stringify({ path, there: !!path && existsSync(path) }));`);
  writeFileSync(join(root, 'prompt.md'), 'x');
  const run = async () => {
    const result = await invokeTirion({ timeoutSec: 20, tirionCmd: `node ${script}` }, join(root, 'prompt.md'), work);
    return { result, seen: JSON.parse(readFileSync(join(work, 'seen.json'), 'utf8')) };
  };
  delete process.env.FLAKELEDGER_TIRION_READS;
  const limited = await run();
  assert.equal(limited.seen.there, true);
  assert.equal(existsSync(limited.seen.path), false);
  assert.ok(limited.result.readsBlocked! > 0);
  process.env.FLAKELEDGER_TIRION_READS = 'open';
  const open = await run();
  assert.deepEqual([open.seen.there, open.result.readsBlocked], [false, undefined]);
});

test('a Python environment outside the repository stays readable with its packages and its base Python', t => {
  const { root } = home(t);
  const scripts = join(root, 'envs/app/Scripts'), base = join(root, 'pythons/3.12/bin');
  for (const dir of [scripts, base, join(root, 'envs/app/Lib/site-packages')]) mkdirSync(dir, { recursive: true });
  writeFileSync(join(root, 'envs/app/pyvenv.cfg'), `home = ${base}\r\nversion = 3.12\r\n`);
  assert.deepEqual(toolFolders({ PATH: scripts }).slice(-3), [join(root, 'envs/app'), base, join(root, 'pythons/3.12/lib')]);
});

test('the folders Tirion worked in before are blocked by one line on Windows, however many there are', t => {
  const { root, slash, env } = home(t);
  const app = { ...env, LOCALAPPDATA: join(root, 'local') };
  assert.deepEqual(pastWorkspaces(env.TIRION_HOME, app), []);
  for (const dir of ['.tirion/workspaces/a', '.tirion/workspaces/b', 'local/Tirion/workspaces/c']) mkdirSync(join(root, dir), { recursive: true });
  const expected = process.platform === 'win32' ? ['.tirion/workspaces', 'local/Tirion/workspaces'].map(slash) : [];
  assert.deepEqual(pastWorkspaces(env.TIRION_HOME, app), expected);
  const limits = limitReads(join(root, 'code/repo'), app, root, join(root, 'tmp'))!;
  t.after(limits.remove);
  assert.deepEqual(limits.patterns.slice(0, expected.length), expected);
});

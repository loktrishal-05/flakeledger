import assert from 'node:assert/strict';
import test from 'node:test';
import { configDir, dataDir } from '../src/config/paths.ts';
import { displayValue } from '../src/config/print.ts';
import { parseJsonc } from '../src/config/jsonc.ts';
import { validateConfig, type FlakeConfig } from '../src/config/schema.ts';

test('platform paths use injected home, platform variables and explicit overrides in order', () => {
  const env = { APPDATA: 'roaming', LOCALAPPDATA: 'local', XDG_CONFIG_HOME: 'conf', XDG_DATA_HOME: 'data' };
  assert.equal(configDir({}, 'linux', '/home/demo'), '/home/demo/.config/flakeledger');
  assert.equal(dataDir({}, 'linux', '/home/demo'), '/home/demo/.local/share/flakeledger');
  assert.equal(configDir(env, 'linux'), 'conf/flakeledger');
  assert.equal(dataDir(env, 'linux'), 'data/flakeledger');
  assert.equal(configDir(env, 'win32'), 'roaming\\flakeledger');
  assert.equal(dataDir(env, 'win32'), 'local\\flakeledger');
  assert.equal(configDir({}, 'win32', 'home'), 'home\\AppData\\Roaming\\flakeledger');
  assert.equal(dataDir({}, 'win32', 'home'), 'home\\AppData\\Local\\flakeledger');
  assert.equal(configDir({}, 'darwin', '/Users/demo'), '/Users/demo/.config/flakeledger');
  assert.equal(dataDir({}, 'darwin', '/Users/demo'), '/Users/demo/.local/share/flakeledger');
  assert.equal(configDir(env, 'darwin'), 'conf/flakeledger');
  assert.equal(dataDir(env, 'darwin'), 'data/flakeledger');
  for (const os of ['win32', 'darwin', 'linux'] as const) {
    assert.equal(configDir({ ...env, FLAKELEDGER_CONFIG_DIR: 'override' }, os), 'override');
    assert.equal(dataDir({ ...env, FLAKELEDGER_DATA_DIR: 'override' }, os), 'override');
  }
});

test('text values mask sensitive dotted paths case-insensitively before formatting', () => {
  assert.equal(displayValue('providers.demo.apiKeyEnv', 'EXAMPLE'), '***');
  assert.equal(displayValue('headers.X-TOKEN', ['example']), '***');
  assert.equal(displayValue('mcp.secret.env.name', 'example'), '***');
  assert.equal(displayValue('theme', 'secret-looking value'), 'secret-looking value');
  assert.equal(displayValue('instructions', ['first']), '["first"]');
});

test('JSONC skips comments and trailing commas but preserves escaped string contents', () => {
  const marker = '"// /* text */ ,] ,} \\';
  assert.deepEqual(parseJsonc(`{// start\n"a": [${JSON.stringify(marker)}, /*\n*/ ], // end\n}`, 'file'), { a: [marker] });
  assert.equal(parseJsonc('true // eof', 'file'), true);
  for (const invalid of ['[,]', '{,}', '[1,,]', '1/* */2']) assert.throws(() => parseJsonc(invalid, 'bad'));
});

test('JSONC errors report original file and line without quoting input', () => {
  for (const text of ['{\r\n/* comment */\r\nwrong}', '{\n"x":true,\n"y":undefined\n}', '{\n\n/* unfinished', '[\n1,\n']) {
    assert.throws(() => parseJsonc(text, 'demo.json'), /demo\.json: line 3:/);
  }
});

test('all config sections and variants validate without transforming values', () => {
  const input: FlakeConfig = {
    $schema: 'schema', model: 'p/m', smallModel: 'p/s', defaultAgent: 'custom',
    providers: {
      p: { type: 'openai-compatible', baseUrl: 'base', apiKeyEnv: 'ENV_NAME', headers: { lang: 'en' },
        models: { m: { name: 'M', contextWindow: 10, maxOutput: 5, inputCostPerMTok: 0.5, outputCostPerMTok: 1, reasoning: false } } },
      a: { type: 'anthropic' }, t: { type: 'tirion' }, s: { type: 'scripted' },
    },
    permissions: ['allow', 'ask', 'deny'].map(action => ({ tool: 'read', action, pattern: '*' } as const)) as FlakeConfig['permissions'],
    mode: 'auto', theme: 'custom', motion: 'full', keybinds: { send: 'enter' }, instructions: ['note'],
    mcp: { local: { type: 'local', command: ['demo', 'arg'], env: { LANG: 'C' }, enabled: true },
      remote: { type: 'remote', url: 'https://example.test/mcp', headers: {}, enabled: false } },
    lean: { maxNewDependencies: 0, maxNewFiles: 2, maxAdditions: 100, maxAdditionRatio: 2.5, maxOutsideFiles: 0 },
    tui: { sidebar: 'hide', scrollSpeed: 2, plain: true }, compaction: { auto: false, reserveTokens: 30 },
  };
  assert.deepEqual(validateConfig(input, 'test'), { config: input, errors: [] });
});

test('invalid types, variants, unknown and missing fields give precise paths and reject the layer', () => {
  const cases: [unknown, string[]][] = [
    [null, ['$']], [[], ['$']], [{ share: true, other: false }, ['share', 'other']],
    [{ model: 'plain' }, ['model']], [{ model: '/m' }, ['model']], [{ model: 'p/' }, ['model']],
    [{ $schema: {}, smallModel: 1, defaultAgent: [], theme: true }, ['$schema', 'smallModel', 'defaultAgent', 'theme']],
    [{ mode: 'wrong', motion: 'wrong', instructions: [0], keybinds: [] }, ['mode', 'motion', 'instructions.0', 'keybinds']],
    [{ providers: { a: {}, b: { type: 'bad', headers: { X: 0 } } } }, ['providers.a.type', 'providers.b.type', 'providers.b.headers.X']],
    [{ providers: { p: { type: 'tirion', models: { m: { reasoning: 1, maxOutput: Infinity } } } } },
      ['providers.p.models.m.reasoning', 'providers.p.models.m.maxOutput']],
    [{ permissions: {} }, ['permissions']], [{ permissions: [{ action: 'skip' }] }, ['permissions.0.tool', 'permissions.0.action']],
    [{ mcp: { a: null, b: {}, c: { type: 'local', command: ['demo', 1] }, d: { type: 'remote', command: 'x' } } },
      ['mcp.a', 'mcp.b.type', 'mcp.c.command.1', 'mcp.d.url', 'mcp.d.command']],
    [{ lean: { maxNewFiles: -1, maxAdditions: 1.5, maxAdditionRatio: 0, maxOutsideFiles: Infinity } },
      ['lean.maxNewFiles', 'lean.maxAdditions', 'lean.maxAdditionRatio', 'lean.maxOutsideFiles']],
    [{ tui: { sidebar: 'left', plain: 0 }, compaction: { reserveTokens: 'one' } }, ['tui.sidebar', 'tui.plain', 'compaction.reserveTokens']],
  ];
  for (const [value, paths] of cases) {
    const { config, errors } = validateConfig(value, 'example');
    assert.deepEqual(config, {});
    assert.deepEqual(errors.map(error => error.path), paths);
    assert.ok(errors.every(error => error.message.includes('example')));
  }
});

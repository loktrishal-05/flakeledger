import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const allowed = new Set('PATH SYSTEMROOT COMSPEC PATHEXT TEMP TMP TMPDIR HOME USERPROFILE LANG TERM NO_COLOR CI FLAKE_SEED PYTHONHASHSEED PYTHONDONTWRITEBYTECODE'.split(' '));
const blocked = /KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|PROXY|^AWS_|^GOOGLE_|^AZURE_|^SSH_|^GIT_|^DYLD_|^LD_|^BASH_ENV$|^ENV$|^PROMPT_COMMAND$|^NODE_OPTIONS$|^PYTHONSTARTUP$/i;
let hooks: string | undefined;

export function safeChildEnv(parent: NodeJS.ProcessEnv = process.env, extra: NodeJS.ProcessEnv = {}) {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries({ ...parent, ...extra })) {
    const name = key.toUpperCase();
    if (value !== undefined && !blocked.test(name) && (allowed.has(name) || name.startsWith('LC_') || name.startsWith('FLAKELEDGER_'))) {
      env[key] = value;
    }
  }
  hooks ??= mkdtempSync(join(tmpdir(), 'flakeledger-hooks-'));
  const config = { 'core.hooksPath': hooks, 'core.fsmonitor': 'false', 'credential.helper': '',
    'diff.external': '', 'core.attributesFile': process.platform === 'win32' ? 'NUL' : '/dev/null' };
  env.GIT_CONFIG_NOSYSTEM = '1';
  env.GIT_CONFIG_GLOBAL = process.platform === 'win32' ? 'NUL' : '/dev/null';
  env.GIT_TERMINAL_PROMPT = '0';
  env.GIT_CONFIG_COUNT = String(Object.keys(config).length);
  Object.entries(config).forEach(([key, value], i) => {
    env['GIT_CONFIG_KEY_' + i] = key;
    env['GIT_CONFIG_VALUE_' + i] = value;
  });
  return env;
}

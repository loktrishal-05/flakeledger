import { homedir } from 'node:os';
import { posix, win32 } from 'node:path';

export function configDir(env = process.env, platform = process.platform, home = homedir()) {
  if (env.FLAKELEDGER_CONFIG_DIR) return env.FLAKELEDGER_CONFIG_DIR;
  if (platform === 'win32') {
    return win32.join(env.APPDATA || win32.join(home, 'AppData', 'Roaming'), 'flakeledger');
  }
  return posix.join(env.XDG_CONFIG_HOME || posix.join(home, '.config'), 'flakeledger');
}

export function dataDir(env = process.env, platform = process.platform, home = homedir()) {
  if (env.FLAKELEDGER_DATA_DIR) return env.FLAKELEDGER_DATA_DIR;
  if (platform === 'win32') {
    return win32.join(env.LOCALAPPDATA || win32.join(home, 'AppData', 'Local'), 'flakeledger');
  }
  return posix.join(env.XDG_DATA_HOME || posix.join(home, '.local/share'), 'flakeledger');
}

import { DEFAULT_KEYBINDS, Keymap } from '../src/tui/term/keymap.ts';

export function keybindsTable() {
  const map = new Keymap();
  const rows = Object.keys(DEFAULT_KEYBINDS).map(action =>
    `| \`${action}\` | ${map.describe(action)} |`);
  return ['| Action | Default keys |', '| --- | --- |', ...rows].join('\n');
}

if (import.meta.main) console.log(keybindsTable());

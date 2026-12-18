import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { keybindsTable } from '../scripts/keybinds-table.ts';
import { DEFAULT_KEYBINDS } from '../src/tui/term/keymap.ts';

test('the TUI guide contains the current table and every default action', async () => {
  const guide = await readFile(new URL('../docs/tui.md', import.meta.url), 'utf8');
  const table = keybindsTable();
  assert.ok(guide.replaceAll('\r\n', '\n').includes(table), 'Run node scripts/keybinds-table.ts');
  for (const action of Object.keys(DEFAULT_KEYBINDS)) {
    assert.ok(table.includes(`| \`${action}\` |`), action);
  }
});

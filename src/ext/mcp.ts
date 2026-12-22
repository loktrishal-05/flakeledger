import { realpathSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { McpManager } from '../agent/mcp.ts';
import { allTools } from '../agent/tools/registry.ts';
import { loadConfig } from '../config/load.ts';
import { redactedJson } from '../ledger.ts';

export async function mcpCommand(cwd: string, [command, ...args]: string[]) {
  if (command === 'serve') {
    const { values } = parseArgs({ args, options: { repo: { type: 'string' } } });
    const repo = realpathSync(resolve(cwd, values.repo ?? '.'));
    if (!statSync(repo).isDirectory()) throw new RangeError('Expected a directory for --repo');
    const { serveMcp } = await import('../mcp-server.ts');
    await serveMcp({ repo });
    return 0;
  }
  if (command !== 'list') throw new RangeError('Use mcp list [--json] | mcp serve [--repo dir]');
  const { values: { json } } = parseArgs({ args, options: { json: { type: 'boolean' } } });
  const { config, errors } = loadConfig({ cwd });
  if (errors.length) throw new RangeError(errors.map(e => `${e.path}: ${e.message}`).join('; '));
  const manager = new McpManager({ config: config.mcp, cwd, env: process.env, reserved: allTools().map(t => t.name) });
  const controller = new AbortController();
  const stop = () => controller.abort();
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  try {
    await manager.connectAll(controller.signal);
    if (controller.signal.aborted) return 130;
    const rows = manager.status().map(s => ({ ...s, toolNames: manager.tools(s.name).map(t => t.name) }));
    if (json) console.log(redactedJson(rows));
    else {
      const table = [['SERVER', 'TYPE', 'STATUS', 'TOOLS'],
        ...rows.map(row => [row.name, row.type, row.status, row.toolNames.join(', ') || row.error || '-'])];
      const widths = [0, 1, 2].map(i => Math.max(...table.map(cells => cells[i]!.length)));
      for (const cells of table) console.log(cells.map((cell, i) => i < 3 ? cell.padEnd(widths[i]!) : cell).join('  '));
    }
    return 0;
  } finally {
    await manager.closeAll();
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
  }
}

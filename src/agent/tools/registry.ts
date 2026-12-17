import { scrub } from '../../ledger.ts';
import { glob } from './glob.ts';
import { grep } from './grep.ts';
import { list } from './list.ts';
import { read } from './read.ts';
import type { Tool, ToolContext, ToolResult } from './types.ts';

export function readOnlyTools(): Tool[] {
  return [read, list, glob, grep];
}

export class ToolRegistry {
  readonly #tools = new Map<string, Tool>();

  register(tool: Tool) {
    if (this.#tools.has(tool.name)) throw new Error(`Duplicate tool: ${tool.name}`);
    this.#tools.set(tool.name, tool);
  }

  get(name: string) { return this.#tools.get(name); }
  list() { return [...this.#tools.values()]; }
  describeForModel() {
    return this.list().map(({ name, description, parameters }) => ({ name, description, parameters }));
  }

  async run(name: string, rawInput: unknown, ctx: ToolContext): Promise<ToolResult> {
    const start = performance.now();
    let result: ToolResult;
    try {
      const tool = this.get(name);
      if (!tool) throw new Error(`Unknown tool: ${name}`);
      const parsed = tool.validate(rawInput);
      if (!parsed.ok) throw new Error(parsed.error);
      ctx.signal.throwIfAborted();
      result = await tool.execute(parsed.value, ctx);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      result = { ok: false, output: `Error: ${scrub(message)}` };
    }
    return { ...result, meta: { ...result.meta, durationMs: performance.now() - start } };
  }
}

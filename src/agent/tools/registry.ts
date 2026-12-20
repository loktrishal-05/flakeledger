import { diagnostics } from './diagnostics.ts';
import { scrub } from '../../ledger.ts';
import { applyPatch } from './apply-patch.ts';
import { question } from './question.ts';
import { webfetch } from './webfetch.ts';
import { bash } from './bash.ts';
import { edit } from './edit.ts';
import { todo } from './todo.ts';
import { StaleEditError, write } from './write.ts';
import { glob } from './glob.ts';
import { grep } from './grep.ts';
import { list } from './list.ts';
import { read } from './read.ts';
import { hunt } from './hunt.ts';
import { replay } from './replay.ts';
import { ledger } from './ledger.ts';
import { verify } from './verify.ts';
import type { Tool, ToolContext, ToolResult } from './types.ts';

export function readOnlyTools(): Tool[] {
  return [read, list, glob, grep];
}

export function allTools(): Tool[] {
  return [...readOnlyTools(), diagnostics, write, edit, applyPatch, bash, todo, hunt, replay, ledger, verify, webfetch, question];
}

export class ToolRegistry {
  readonly #tools = new Map<string, Tool>();

  register(tool: Tool) {
    if (this.#tools.has(tool.name)) throw new Error(`Duplicate tool: ${tool.name}`);
    this.#tools.set(tool.name, tool);
  }

  get(name: string) { return this.#tools.get(name); }
  list() { return [...this.#tools.values()]; }
  select(keep: (tool: Tool) => boolean) {
    const registry = new ToolRegistry();
    for (const tool of this.#tools.values()) if (keep(tool)) registry.register(tool);
    return registry;
  }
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
      if (error instanceof StaleEditError) result.meta = { staleEdit: true };
    }
    // Image destinations are data, never model-renderable image directives.
    result.output = result.output.replace(/!\[([^\]\r\n]*)\]\(([^)\r\n]*)\)/g, 'Image: $1 ($2)').replaceAll('![', 'Image [');
    return { ...result, meta: { ...result.meta, durationMs: performance.now() - start } };
  }
}

import { listAgents, type AgentDefinition } from '../agent/prompt/agents.ts';
import { validateConfig, type AgentEntry, type FlakeConfig } from '../config/schema.ts';
import { discoverDocuments } from './documents.ts';

export async function loadAgents({ cwd, configDir, config, trusted }: { cwd: string; configDir: string; config: FlakeConfig; trusted?: boolean }) {
  const builtins = new Map(listAgents(config).map(agent => [agent.id, agent]));
  const entries = new Map<string, AgentEntry>();
  function add(id: string, entry: AgentEntry) {
    if (!/^[a-zA-Z0-9_-]+$/.test(id)) throw new RangeError('Invalid agent name');
    entries.set(id, { ...entries.get(id), ...entry });
  }
  for await (const { name, fields, body, source } of discoverDocuments(cwd, configDir, 'agents')) {
    if (source === 'project' && trusted === false) continue;
    const entry = Object.fromEntries(['description', 'mode', 'model', 'permission']
      .filter(key => fields.has(key)).map(key => [key, fields.get(key)]));
    const tools = fields.get('tools');
    const { config: checked, errors } = validateConfig({ agent: { [name]: {
      ...entry, ...(tools !== undefined && { tools: tools.split(',').map(tool => tool.trim()).filter(Boolean) }),
      prompt: body,
    } } }, `${source} agent ${name}`);
    if (errors.length) throw new RangeError(errors[0]!.message);
    add(name, checked.agent![name]!);
  }
  for (const [name, entry] of Object.entries(config.agent ?? {})) add(name, entry);
  const agents = new Map(builtins);
  for (const [id, entry] of entries) {
    const builtin = builtins.get(id);
    const { description, model, prompt } = entry;
    agents.set(id, {
      ...(builtin ?? { id, label: id, scope: entry.mode ?? 'all', mode: entry.permission ?? 'build',
        tools: entry.tools ?? 'all', color: 'accent' }),
      description: description ?? builtin?.description ?? '', model, prompt,
    });
  }
  return [...agents.values()];
}

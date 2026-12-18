import type { AgentEntry, FlakeConfig } from '../../config/schema.ts';
import type { Token } from '../../tui/theme/tokens.ts';
import type { Mode } from '../permissions.ts';
import { readOnlyTools } from '../tools/registry.ts';

export type AgentDefinition = {
  id: string; label: string; description: string; mode: Mode; tools: string[] | 'all'; color: Token;
  scope: NonNullable<AgentEntry['mode']>; model?: string; prompt?: string;
};

export function listAgents(config: Pick<FlakeConfig, 'mode'>): AgentDefinition[] {
  const read = readOnlyTools().map(tool => tool.name);
  return [
    { id: 'build', label: 'Build', description: 'Implement and test changes.', mode: config.mode ?? 'build',
      tools: 'all', color: 'accent', scope: 'primary' },
    { id: 'plan', label: 'Plan', description: 'Inspect the project and propose a numbered plan.', mode: 'plan',
      tools: [...read, 'todo', 'webfetch', 'task'], color: 'proposed', scope: 'primary' },
    { id: 'explore', label: 'Explore', description: 'Read-only subagent for codebase questions.', mode: 'plan',
      tools: read, color: 'textSecondary', scope: 'subagent' },
    { id: 'general', label: 'General', description: 'Handle delegated coding tasks.', mode: 'build',
      tools: 'all', color: 'accent', scope: 'subagent' },
  ];
}

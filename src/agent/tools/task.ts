import { inputs, text } from './input.ts';
import type { Tool } from './types.ts';

type Delegation = { agent: string; prompt: string };

export function task(execute: Tool<Delegation>['execute']): Tool<Delegation> {
  return {
    name: 'task', kind: 'other', description: 'Delegate a prompt to a subagent such as explore or general.',
    ...inputs<Delegation>({ agent: text, prompt: text }, ['agent', 'prompt']),
    target: input => input.agent, title: input => `Task: ${input.agent}`, execute,
  };
}

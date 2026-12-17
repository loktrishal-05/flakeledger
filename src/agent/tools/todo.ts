import { inputs, text } from './input.ts';
import type { Tool } from './types.ts';
import { output } from './util.ts';

const marks = { pending: ' ', active: '>', done: 'x', cancelled: '-' };
type Item = { id: string; text: string; status: keyof typeof marks };
type Input = { items: Item[] };
const item = inputs<Item>({ id: text, text, status: text }, ['id', 'text', 'status']);
export const todoStore = new Map<string, Item[]>();

export const todo: Tool<Input> = {
  name: 'todo', kind: 'other', description: 'Replace the checklist for this session.',
  parameters: {
    type: 'object', required: ['items'], additionalProperties: false,
    properties: { items: { type: 'array', items: {
      ...item.parameters, properties: { id: text, text, status: { type: 'string', enum: Object.keys(marks) } },
    } } },
  },
  validate(input) {
    if (!input || typeof input !== 'object' || !('items' in input) || !Array.isArray(input.items)
      || Object.keys(input).length !== 1) return { ok: false, error: 'Expected items array' };
    const ids = new Set<string>();
    const items: Item[] = [];
    for (const raw of input.items) {
      const parsed = item.validate(raw);
      if (!parsed.ok) return parsed;
      const { id, status } = parsed.value;
      if (!Object.hasOwn(marks, status)) return { ok: false, error: 'Invalid todo status' };
      if (ids.has(id)) return { ok: false, error: 'Duplicate todo id' };
      ids.add(id);
      items.push(parsed.value);
    }
    return { ok: true, value: { items } };
  },
  target: () => 'todo',
  title: ({ items }) => `Update ${items.length} todos`,
  async execute({ items }, ctx) {
    todoStore.set(ctx.sessionId, items);
    return output(items.map(({ text, status }) => `- [${marks[status]}] ${text}`).join('\n'));
  },
};

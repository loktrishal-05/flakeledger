import { inputs, text } from './input.ts';
import type { Question, Tool } from './types.ts';

export const question: Tool<Question> = {
  name: 'question', kind: 'read',
  description: 'Ask only when genuinely blocked on a user decision. Offer concrete options when possible.',
  ...inputs<Question>({
    question: text, options: { type: 'array', items: text, minItems: 2, maxItems: 6 },
    multiple: { type: 'boolean' },
  }, ['question']),
  target: q => q.question,
  title: q => q.question,
  async execute(q, ctx) {
    const answer = await ctx.ask?.(q);
    return { ok: true, output: Array.isArray(answer) ? answer.join(', ') : answer ?? 'The user did not answer' };
  },
};

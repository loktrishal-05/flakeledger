import { inputs, positive } from './input.ts';
import type { Tool } from './types.ts';

type Input = { action: 'status' | 'recent'; limit?: number };

export const ledger: Tool<Input> = {
  name: 'ledger', kind: 'read', description: 'Check the session ledger integrity or show recent events.',
  ...inputs<Input>({ action: { type: 'string', enum: ['status', 'recent'] }, limit: { ...positive(10), maximum: 100 } }, ['action']),
  target: input => input.action,
  title: input => `Ledger ${input.action}`,
  async execute({ action, limit = 10 }, { ledger }) {
    if (!ledger) return { ok: false, output: 'no session ledger' };
    if (action === 'recent') {
      const events = await ledger.recent(limit);
      return { ok: true, output: events.join('\n') || 'no events' };
    }
    const status = await ledger.verify();
    return { ok: true, output: `events: ${status.events}, ok: ${status.ok}`, meta: status };
  },
};

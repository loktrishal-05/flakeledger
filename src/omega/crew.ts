import { agent } from '@future-agi/omega-core';

export function createCrew(model: string) {
  return {
    hunter: agent({ id: 'hunter', name: 'Hunter', model, handoffs: ['fixer'],
      instructions: 'Collect seeded attempts and use only rule-based verdicts.' }),
    fixer: agent({ id: 'fixer', name: 'Fixer', model, handoffs: ['verifier'],
      instructions: 'Propose a bounded fix. Never publish changes.' }),
    verifier: agent({ id: 'verifier', name: 'Verifier', model, handoffs: ['reporter', 'fixer'],
      instructions: 'Require execution evidence. Return rejected proposals only within the retry budget.' }),
    reporter: agent({ id: 'reporter', name: 'Reporter', model, tools: [], handoffs: [],
      instructions: 'Summarize the supplied counts in one short plain-text sentence without digits or estimates. Do not claim fixes or approvals.' }),
  };
}

export function verifierTarget(rejected: boolean, attempt: number) {
  return rejected && attempt >= 1 && attempt < 3 ? 'fixer' : 'reporter';
}

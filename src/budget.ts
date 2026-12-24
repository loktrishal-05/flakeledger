import type { LedgerRecord } from './ledger.ts';

export function budgetTotals(history: LedgerRecord[]) {
  let limit = Infinity;
  let debits = 0;
  let used = 0;
  let exhausted = false;
  for (const row of history) {
    if (row.action === 'budget_hold') used++;
    if (row.action === 'budget_debit') debits++;
    if (row.action === 'budget_exhausted') exhausted = true;
    if (row.action === 'shift_started' || row.action === 'resumed') {
      const cap = (row.config as { maxTirionCalls?: number })?.maxTirionCalls;
      if (cap !== undefined) limit = Math.min(limit, cap);
    }
  }
  return { limit, used, exhausted, debits };
}

// An unmatched hold may have launched a child before a crash. Never refund it.
export function callBudget(history: LedgerRecord[], requested: number, event: (action: string, fields: object) => void) {
  const totals = budgetTotals(history);
  const limit = Math.min(requested, totals.limit);
  let { used, exhausted } = totals;
  function checkLimit() {
    if (used >= limit && !exhausted) {
      event('budget_exhausted', { role: 'fixer', used, limit });
      exhausted = true;
    }
  }
  checkLimit();
  let suspended = false;
  return {
    available: () => !suspended && used < limit,
    /** Stop calls for this process only. A resumed shift tries again. */
    suspend() { suspended = true; },
    hold(fields: object) {
      if (used >= limit) throw new RangeError('Tirion budget exhausted');
      const reservation = { ...fields, used: ++used, limit };
      event('budget_hold', reservation);
      if (used === Math.ceil(limit * 0.75)) event('budget_warning', reservation);
      return () => {
        event('budget_debit', reservation);
        checkLimit();
      };
    },
  };
}

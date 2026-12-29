/**
 * Aggregation rules for `/api/wallets/liquidity/monthly-summary` — aligned with panel totals:
 * - Expenses / “salió”: debt outflows only (loan payments + credit-card payments).
 *   Recurring templates (rent, subscriptions) are excluded.
 * - Income: per fortnight, `source === '__OVERRIDE__'` replaces other rows (same as reports).
 */

export const INCOME_OVERRIDE_SOURCE = '__OVERRIDE__';

export const effectiveFortnightIncome = (
  rows: Array<{ amount: number; source: string | null }>,
): number => {
  const override = rows.find((r) => r.source === INCOME_OVERRIDE_SOURCE);
  if (override) return override.amount;
  return rows
    .filter((r) => r.source !== INCOME_OVERRIDE_SOURCE)
    .reduce((s, r) => s + r.amount, 0);
};

/** Income of several quincenas: an adjusted income replaces the rows of its own quincena only. */
export const effectiveIncomeAcrossFortnights = (
  incomes: Array<{ fortnight_id: number; amount: unknown; source: string | null }>,
): number => {
  const byFortnight = new Map<number, { amount: number; source: string | null }[]>();
  for (const { fortnight_id, amount, source } of incomes) {
    const rows = byFortnight.get(fortnight_id) ?? [];
    rows.push({ amount: Number(amount), source });
    byFortnight.set(fortnight_id, rows);
  }
  return [...byFortnight.values()].reduce((sum, rows) => sum + effectiveFortnightIncome(rows), 0);
};

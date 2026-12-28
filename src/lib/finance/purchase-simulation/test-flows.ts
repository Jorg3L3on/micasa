import { listQuincenas, quincenaKey, type BaselineFlow } from '@/lib/finance/purchase-simulation/series';

/** Money in the accounts today in the simulation tests. */
export const TEST_OPENING = 8000;

/**
 * Fictional household for tests: every quincena closes with TEST_OPENING in the
 * accounts without the purchase, except the ones in `closesAt` (by quincenaKey).
 */
export const flowsClosingAt = (
  today: string,
  until: string,
  closesAt: Record<string, number> = {},
): BaselineFlow[] => {
  let balance = TEST_OPENING;
  return listQuincenas(today, until).flatMap((ref) => {
    const closing = closesAt[quincenaKey(ref)] ?? TEST_OPENING;
    const spent = balance + 16500 - closing;
    balance = closing;
    // The first quincena may have started: its money moves on its last day.
    const date = `${ref.year}-${String(ref.month).padStart(2, '0')}-${ref.period === 'FIRST' ? '14' : '27'}`;
    return [
      { date, amount: 16500, kind: 'income' as const, name: 'Sueldo', walletName: 'Débito prueba', estimated: false },
      { date, amount: spent, kind: 'template' as const, name: 'Renta y servicios', walletName: 'Débito prueba', estimated: false },
    ];
  });
};

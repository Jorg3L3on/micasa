import { listQuincenas } from '@/lib/finance/purchase-simulation/series';
import { flowsClosingAt, TEST_OPENING } from '@/lib/finance/purchase-simulation/test-flows';
import type { SimulationBaseline, SimulationWallet } from '@/lib/finance/purchase-simulation/simulate';

/** Fictional data for UI tests: two cards and one debit wallet. */
export const TEST_WALLETS: SimulationWallet[] = [
  { id: 7, name: 'Tarjeta Uno', type: 'CREDIT_CARD', isCard: true, providerIconKey: null, balance: null, debt: 8900, limit: 25000, available: 16100, cutoffDay: 5, dueDay: 25, aprAnnualPct: 48 },
  { id: 8, name: 'Tarjeta Dos', type: 'CREDIT_CARD', isCard: true, providerIconKey: null, balance: null, debt: 20200, limit: 30000, available: 9800, cutoffDay: 20, dueDay: 10, aprAnnualPct: 42 },
  { id: 3, name: 'Débito prueba', type: 'DEBIT_CARD', isCard: false, providerIconKey: null, balance: TEST_OPENING, debt: null, limit: null, available: null, cutoffDay: null, dueDay: null, aprAnnualPct: null },
];

/** The quincenas the GET would send: tight 2ª quincenas in diciembre 2026 and enero 2027, the first four created. */
export function fakeBaseline(today: string, until: string): SimulationBaseline {
  return {
    as_of: today,
    until,
    flows: flowsClosingAt(today, until, { '2026-12-2': 250, '2027-01-2': 750 }),
    created_keys: listQuincenas(today, until).slice(0, 4).map((r) => `${r.year}-${String(r.month).padStart(2, '0')}-${r.period === 'FIRST' ? 1 : 2}`),
    card_consumption: [],
    opening_balance: TEST_OPENING,
  };
}

import { describe, expect, it } from 'vitest';
import { buildPurchasePlan, type PlanWallet } from '@/lib/finance/purchase-simulation/plan';
import {
  buildQuincenaSeries,
  defaultHorizonEnd,
  purchaseFlows,
  verdictFacts,
  type BaselineFlow,
} from '@/lib/finance/purchase-simulation/series';
import { flowsClosingAt, TEST_OPENING } from '@/lib/finance/purchase-simulation/test-flows';

const TODAY = '2026-11-14';
const ml: PlanWallet = { id: 7, name: 'Tarjeta ML', isCard: true, cutoff_day: 5, due_day: 25 };
const azul: PlanWallet = { id: 8, name: 'Tarjeta Azul', isCard: true, cutoff_day: 20, due_day: 10 };

/** The money gets tight in the 2ª quincenas of diciembre and enero. */
const DIPS = { '2026-12-2': 250, '2027-01-2': 650 };

const created = new Set(['2026-11-1', '2026-11-2', '2026-12-1', '2026-12-2']);

const run = (wallet: PlanWallet, months: number, closesAt: Record<string, number> = DIPS, total = 6000) => {
  const plan = buildPurchasePlan({ total, date: TODAY, mode: 'msi', wallet, months });
  const until = defaultHorizonEnd(plan);
  const series = buildQuincenaSeries({
    todayYmd: TODAY,
    untilYmd: until,
    baseline: flowsClosingAt(TODAY, until, closesAt),
    purchase: purchaseFlows(plan, 'Carrito', until),
    createdKeys: created,
    openingBalance: TEST_OPENING,
  });
  return { plan, series, facts: verdictFacts(series, 0) };
};

describe('buildQuincenaSeries', () => {
  it('Shein fixture: every cuota of 12 MSI on corte 5 / pago 25 lands in a 2ª quincena', () => {
    const { series } = run(ml, 12);
    const withPurchase = series.filter((r) => r.compra > 0);
    expect(withPurchase).toHaveLength(12);
    expect(withPurchase.every((r) => r.period === 'SECOND')).toBe(true);
    expect(series[0].key).toBe('2026-11-1');
    expect(series.at(-1)!.key).toBe('2027-11-2');
  });

  it('marks quincenas without a Fortnight row as estimated', () => {
    const { series } = run(ml, 12);
    expect(series.find((r) => r.key === '2026-12-2')!.estimated).toBe(false);
    expect(series.find((r) => r.key === '2027-01-1')!.estimated).toBe(true);
  });

  it('the purchase lowers queda by its cuota, and sinCompra stays the baseline', () => {
    const { series } = run(ml, 12);
    const withCuota = series.find((r) => r.compra > 0)!;
    expect(withCuota.compra).toBe(500);
    expect(withCuota.sinCompra - withCuota.queda).toBe(500);
  });

  it('budgets and other outflows reduce queda like Panel', () => {
    const series = buildQuincenaSeries({
      todayYmd: TODAY,
      untilYmd: '2026-11-29',
      baseline: [
        { date: '2026-11-20', amount: 1000, kind: 'income', name: 'Sueldo', walletName: 'D', estimated: false },
        { date: '2026-11-29', amount: 300, kind: 'budget', name: 'Súper', walletName: 'Presupuesto', estimated: false },
      ],
      purchase: [],
      createdKeys: new Set(),
      openingBalance: 0,
    });
    expect(series.find((r) => r.key === '2026-11-2')!.queda).toBe(700);
  });

  it('past-due items land in the current quincena', () => {
    const series = buildQuincenaSeries({
      todayYmd: TODAY,
      untilYmd: '2026-11-29',
      baseline: [{ date: '2026-10-30', amount: 200, kind: 'expense', name: 'Vencido', walletName: 'D', estimated: false }],
      purchase: [],
      createdKeys: new Set(),
      openingBalance: 0,
    });
    expect(series[0].comprometido).toBe(200);
  });
});

describe('verdictFacts', () => {
  it('amber: one or two quincenas in rojo', () => {
    const { facts } = run(ml, 12);
    expect(facts.level).toBe('amber');
    expect(facts.redKeys).toEqual(['2026-12-2', '2027-01-2']);
    expect(facts.newRedKeys).toEqual(facts.redKeys);
    expect(facts.baselineRedCount).toBe(0);
    expect(facts.tightestKey).toBe('2027-01-2');
  });

  it('green: the same cart when the money never gets tight', () => {
    const { facts } = run(azul, 12, {});
    expect(facts.level).toBe('green');
    expect(facts.redKeys).toHaveLength(0);
  });

  it('red from three quincenas in rojo on', () => {
    const { facts } = run(ml, 12, DIPS, 60000);
    expect(facts.redKeys.length).toBeGreaterThanOrEqual(3);
    expect(facts.level).toBe('red');
  });

  it('red when the purchase is over the card limit even if the money is there', () => {
    const { series } = run(azul, 12);
    expect(verdictFacts(series, 200).level).toBe('red');
  });
});

describe('saldo de las cuentas', () => {
  const flow = (date: string, amount: number, kind: 'income' | 'expense'): BaselineFlow => ({
    date, amount, kind, name: kind, walletName: 'Débito', estimated: false,
  });
  const build = (openingBalance: number, baseline: BaselineFlow[], cuota = 0) =>
    buildQuincenaSeries({
      todayYmd: TODAY,
      untilYmd: '2026-12-14',
      baseline,
      purchase: cuota
        ? [{ date: '2026-11-25', amount: cuota, name: 'Cuota', walletName: 'Débito', kind: 'purchase', estimated: false }]
        : [],
      createdKeys: new Set(),
      openingBalance,
    });

  it('starts from the opening balance and carries it, with and without the purchase', () => {
    const rows = build(800, [flow('2026-11-14', 1000, 'income'), flow('2026-11-20', 1500, 'expense')], 200);
    expect(rows.map((r) => [r.saldoSin, r.saldo])).toEqual([[1800, 1800], [300, 100], [300, 100]]);
  });

  it('a quincena that spends more than it earns is fine while the accounts cover it', () => {
    const rows = build(5000, [flow('2026-11-20', 1500, 'expense'), flow('2026-12-10', 200, 'expense')], 300);
    const facts = verdictFacts(rows, 0);
    expect(facts).toMatchObject({ level: 'green', redKeys: [], tightestSaldo: 3000, tightestSaldoSin: 3300, baselineTightest: 3300 });
    // The worst quincena by itself is 2ª nov (−1,800); the accounts are lowest at the end of 1ª dic.
    expect(facts.tightestKey).toBe('2026-12-1');
  });

  it('a quincena that earns more than it spends is still rojo when the accounts start below zero', () => {
    const facts = verdictFacts(build(-700, [flow('2026-11-20', 100, 'income')]), 0);
    expect(facts.redKeys).toEqual(['2026-11-1', '2026-11-2', '2026-12-1']);
    expect(facts.tightestSaldo).toBe(-700);
  });

  it('justa compares what stays in the accounts, not the quincena alone', () => {
    const flows = [flow('2026-11-20', 1000, 'income'), flow('2026-11-20', 1000, 'expense')];
    expect(verdictFacts(build(5000, flows, 50), 0).justaKeys).toEqual([]);
    expect(verdictFacts(build(100, flows, 50), 0).justaKeys).toEqual(['2026-11-2']);
  });
});

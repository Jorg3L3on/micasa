import { describe, expect, it } from 'vitest';
import { buildMonthKeyRange, shiftMonthKey } from '@/lib/finance/liquidity-chart-range';
import {
  buildMonthDebtItems,
  monthDebtItemsTotal,
  monthDebtPaymentsTotal,
  type MonthDebtItem,
} from '@/lib/finance/liquidity-month-debt-items';
import {
  liquidityPanelDebtItems,
  toLiquidityPanel,
  type LiquidityPanelResponse,
} from '@/lib/finance/liquidity-panel-view';
import type {
  LiquidityMilestone,
  LiquidityProjectionResult,
  LiquidityProjectionTrack,
} from '@/lib/finance/liquidity-projection.service';

const MONTHS = buildMonthKeyRange('2026-10', '2028-03');
const RECORDED = new Set(['2026-10', '2026-11', '2026-12']);
const ICONS = new Map<number, string | null>([
  [7, 'MERCADO_PAGO'],
  [9, null],
]);

const track = (
  overrides: Partial<LiquidityProjectionTrack> & Pick<LiquidityProjectionTrack, 'id' | 'schedule'>,
): LiquidityProjectionTrack => ({
  kind: 'msi',
  title: 'iPad',
  subtitle: 'Tarjeta · 3 mensualidades',
  start_month_key: overrides.schedule[0]?.month_key ?? '2027-01',
  end_month_key: overrides.schedule.at(-1)?.month_key ?? '2027-03',
  finishes_in_horizon: true,
  monthly_amount: 100,
  wallet_id: 7,
  wallet_name: 'Tarjeta',
  ...overrides,
});

const cardDue = (due_date: string, wallet_id: number, amount: number): LiquidityMilestone =>
  ({
    due_date,
    obligations: [
      {
        source: 'credit_card_statement',
        wallet_id,
        wallet_name: `Tarjeta ${wallet_id}`,
        next_due_payment: amount,
      },
      { source: 'unpaid_expense', wallet_id: 1, wallet_name: 'Efectivo', next_due_payment: 55 },
    ],
  }) as unknown as LiquidityMilestone;

const recordedItem: MonthDebtItem = {
  id: 'loan-6-2026-12',
  kind: 'loan',
  title: 'Préstamo',
  subtitle: 'Caja',
  amount: 17000.1,
};

/** Same steps as the service: calendars first, recorded balances on top. */
const projectionOf = (
  tracks: LiquidityProjectionTrack[],
  milestones: LiquidityMilestone[] = [],
): LiquidityProjectionResult => {
  const built = buildMonthDebtItems(MONTHS, milestones, tracks, [], ICONS);
  return {
    as_of: '2026-12-24',
    milestones,
    summary: { funding_total: 1234.56 },
    projection_events: [],
    projection_tracks: tracks,
    monthly_series: MONTHS.map((month_key) => {
      const debt_items = RECORDED.has(month_key) ? [recordedItem] : built.get(month_key)!;
      return { month_key, debt_items, outstanding_debt_total: monthDebtItemsTotal(debt_items) };
    }),
  } as unknown as LiquidityProjectionResult;
};

const throughTheWire = (projection: LiquidityProjectionResult): LiquidityPanelResponse =>
  JSON.parse(JSON.stringify(toLiquidityPanel(projection, ICONS, RECORDED)));

const expectSameMonths = (projection: LiquidityProjectionResult) => {
  const panel = throughTheWire(projection);
  expect(panel.monthly_series.map((month) => month.month_key)).toEqual(MONTHS);
  projection.monthly_series.forEach((month, index) => {
    const sent = panel.monthly_series[index]!;
    const items = liquidityPanelDebtItems(panel, month.month_key);
    expect(JSON.stringify(items)).toBe(JSON.stringify(month.debt_items));
    expect(sent.payments_total).toBe(monthDebtPaymentsTotal(month.debt_items));
    expect(sent.outstanding_debt_total).toBe(month.outstanding_debt_total);
  });
  return panel;
};

describe('liquidity panel view', () => {
  it('rebuilds loans, compras a meses, card dues and recorded months unchanged', () => {
    const panel = expectSameMonths(
      projectionOf(
        [
          track({
            id: 'lender-3',
            kind: 'loan',
            title: 'Caja del barrio',
            subtitle: '2 contratos · 5 pagos',
            wallet_id: undefined,
            wallet_name: undefined,
            lender_name: 'Caja del barrio',
            lender_icon_key: null,
            schedule: [
              // Fortnightly: two payments in one month, then a gap, then another amount.
              { month_key: '2027-01', amount: 333.33 },
              { month_key: '2027-01', amount: 333.33 },
              { month_key: '2027-03', amount: 333.34 },
              { month_key: '2027-04', amount: 0.1 },
            ],
            contracts: [
              {
                loan_id: 3,
                name: 'Nómina',
                is_payroll: true,
                schedule: [
                  { month_key: '2027-01', amount: 333.33, due_date: '2027-01-14' },
                  { month_key: '2027-01', amount: 333.33, due_date: '2027-01-29' },
                ],
              },
              {
                loan_id: 4,
                name: 'Auto',
                is_payroll: false,
                schedule: [
                  { month_key: '2027-03', amount: 333.34, due_date: '2027-03-31' },
                  { month_key: '2027-04', amount: 0.1, due_date: '2027-04-30' },
                ],
              },
            ],
          }),
          track({
            id: 'msi-1',
            schedule: ['31', '28', '31', '30'].map((day, index) => {
              const month_key = shiftMonthKey('2027-01', index);
              return { month_key, amount: 619.76, due_date: `${month_key}-${day}` };
            }),
          }),
          track({
            id: 'plan-2',
            kind: 'installment_plan',
            wallet_id: 9,
            wallet_name: undefined,
            // Due in the following month: the full date must survive.
            schedule: [{ month_key: '2027-02', amount: 80, due_date: '2027-03-05' }],
          }),
          track({ id: 'msi-past', schedule: [{ month_key: '2026-11', amount: 10 }] }),
        ],
        [cardDue('2027-01-05', 7, 2700), cardDue('2027-01-20', 9, 0), cardDue('2026-12-20', 7, 5)],
      ),
    );

    expect(Object.keys(panel.debt_source.listed_months)).toEqual([...RECORDED]);
    expect(panel.debt_source.tracks.map((sent) => sent.id)).toEqual([
      'lender-3',
      'msi-1',
      'plan-2',
    ]);
    expect(panel.summary).toEqual({ funding_total: 1234.56 });
  });

  it('sends a long steady calendar as one run, also across a year end', () => {
    const schedule = Array.from({ length: 15 }, (_, index) => {
      const month_key = shiftMonthKey('2027-01', index);
      return { month_key, amount: 250.5, due_date: `${month_key}-08` };
    });
    const panel = expectSameMonths(projectionOf([track({ id: 'msi-1', schedule })]));
    expect(panel.debt_source.tracks[0]!.payments).toEqual([['2027-01', 15, 250.5, '08']]);
  });

  it('keeps tracks without a schedule and the order of equal debts', () => {
    const same = { title: 'Igual', schedule: [{ month_key: '2027-05', amount: 100 }] };
    expectSameMonths(
      projectionOf([
        track({ id: 'msi-b', ...same }),
        track({ id: 'msi-a', ...same }),
        track({ id: 'msi-annuity', schedule: [], monthly_amount: 45.67 }),
      ]),
    );
  });

  it('matches on 300 generated accounts', () => {
    let seed = 7;
    const random = (max: number) => {
      seed = (seed * 48271) % 2147483647;
      return seed % max;
    };
    for (let account = 0; account < 300; account += 1) {
      const tracks = Array.from({ length: random(12) }, (_, id) => {
        const isLoan = random(3) === 0;
        let month_key = shiftMonthKey('2026-10', random(14));
        const schedule = Array.from({ length: 1 + random(14) }, () => {
          month_key = shiftMonthKey(month_key, random(5) === 0 ? random(3) : 1);
          return {
            month_key,
            amount: random(4) === 0 ? random(100000) / 100 : 812.35,
            due_date: `${month_key}-${String(1 + random(28)).padStart(2, '0')}`,
          };
        });
        return track({
          id: `${isLoan ? 'lender' : 'msi'}-${id}`,
          kind: isLoan ? 'loan' : 'msi',
          title: `Deuda ${random(4)}`,
          schedule,
          wallet_id: [7, 9, 11][random(3)],
          ...(isLoan
            ? {
                lender_name: 'Caja',
                contracts: [{ loan_id: id, name: 'Contrato', is_payroll: false, schedule }],
              }
            : {}),
        });
      });
      const milestones = Array.from({ length: random(6) }, () =>
        cardDue(`${MONTHS[random(MONTHS.length)]}-1${random(9)}`, 7, random(5000) / 100),
      );
      expectSameMonths(projectionOf(tracks, milestones));
    }
  });

  it('does not let the screen read what the panel leaves out', () => {
    const panel = throughTheWire(projectionOf([]));
    // @ts-expect-error -- only the full projection has milestones
    expect(panel.milestones).toBeUndefined();
    // @ts-expect-error -- only the full projection has tracks
    expect(panel.projection_tracks).toBeUndefined();
    // @ts-expect-error -- read a month's debts with liquidityPanelDebtItems
    expect(panel.monthly_series[0]!.debt_items).toBeUndefined();
  });
});

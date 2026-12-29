import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OwnerFilter } from '@/lib/server/get-owner-context';

const mockQueries = vi.hoisted(() => ({
  fetchFortnightsCurrent: vi.fn(),
  fetchAlertExpenses: vi.fn(),
  fetchIncomeCurrent: vi.fn(),
}));

const mockOrphanPay = vi.hoisted(() => vi.fn());
const mockCardDue = vi.hoisted(() => vi.fn());
const mockLoanAgg = vi.hoisted(() => vi.fn());

vi.mock('./alerts.queries', () => mockQueries);
vi.mock('@/lib/finance/planning-credit-card-payments', () => ({
  aggregateOrphanCreditCardPaymentsForPlanning: mockOrphanPay,
  unionPaidAtRangeFromFortnights: vi.fn(() => ({
    from: new Date('2026-06-01T12:00:00.000Z'),
    to: new Date('2026-06-15T12:00:00.000Z'),
  })),
}));
vi.mock('@/lib/finance/credit-card-statement.service', () => ({
  sumPlannerCardDueForPeriodScope: mockCardDue,
}));
vi.mock('@/lib/finance/loan.service', () => ({
  aggregateLoanPaymentsForFortnights: mockLoanAgg,
}));

import { getAlerts } from './alerts.service';

const ownerFilter: OwnerFilter = { user_id: 1, house_id: null };

const fortnightCurrent = {
  id: 10,
  start_date: new Date('2026-06-01T12:00:00.000Z'),
  end_date: new Date('2026-06-15T12:00:00.000Z'),
  month: 6,
  year: 2026,
  period: 'FIRST' as const,
};

const emptyLoanAggregate = {
  total: 0,
  paidTotal: 0,
  pendingTotal: 0,
  count: 0,
  pendingCount: 0,
  payments: [],
  upcoming: [],
};

const setupEmptyPeriod = () => {
  mockQueries.fetchFortnightsCurrent.mockResolvedValue([]);
  mockQueries.fetchAlertExpenses.mockResolvedValue([]);
  mockQueries.fetchIncomeCurrent.mockResolvedValue([]);
  mockOrphanPay.mockResolvedValue({ total: 0, count: 0 });
  mockCardDue.mockResolvedValue({ total: 0, cardCount: 0 });
  mockLoanAgg.mockResolvedValue(emptyLoanAggregate);
};

beforeEach(() => {
  vi.clearAllMocks();
  setupEmptyPeriod();
});

describe('getAlerts', () => {
  it('returns empty alerts when no fortnights exist', async () => {
    const data = await getAlerts({ ownerFilter, view: 'biweekly' });
    expect(data.alerts).toEqual([]);
    expect(data.period).toMatchObject({
      year: expect.any(Number),
      month: expect.any(Number),
      period: expect.stringMatching(/^(FIRST|SECOND)$/),
    });
  });

  it('emits missing income alert when fortnights exist but income is zero', async () => {
    mockQueries.fetchFortnightsCurrent.mockResolvedValue([fortnightCurrent]);

    const data = await getAlerts({
      ownerFilter,
      view: 'biweekly',
      month: '6',
      year: '2026',
      period: 'FIRST',
    });

    expect(data.alerts.some((a) => a.type === 'missing_income')).toBe(true);
    expect(data.period).toEqual({ year: 2026, month: 6, period: 'FIRST' });
  });

  it('emits high commitment alert when expenses reach 80% of income', async () => {
    mockQueries.fetchFortnightsCurrent.mockResolvedValue([fortnightCurrent]);
    mockQueries.fetchAlertExpenses.mockResolvedValue([
      {
        amount: 800,
        is_paid: false,
        due_day: null,
        fortnight: { month: 6, year: 2026, period: 'FIRST' },
      },
    ]);
    mockQueries.fetchIncomeCurrent.mockResolvedValue([
      { amount: 1000, source: 'job' },
    ]);

    const data = await getAlerts({
      ownerFilter,
      view: 'biweekly',
      month: '6',
      year: '2026',
      period: 'FIRST',
    });

    expect(data.alerts.some((a) => a.type === 'high_commitment')).toBe(true);
  });

  describe('an adjusted income replaces only its own quincena', () => {
    const alertTypes = async (
      view: 'month' | 'biweekly',
      incomes: { fortnight_id: number; amount: number; source: string | null }[],
    ) => {
      mockQueries.fetchFortnightsCurrent.mockResolvedValue(
        view === 'month'
          ? [fortnightCurrent, { ...fortnightCurrent, id: 11, period: 'SECOND' as const }]
          : [fortnightCurrent],
      );
      mockQueries.fetchAlertExpenses.mockResolvedValue([
        { amount: 8000, is_paid: true, due_day: null, fortnight: { month: 6, year: 2026, period: 'FIRST' } },
      ]);
      mockQueries.fetchIncomeCurrent.mockResolvedValue(incomes);
      const { alerts } = await getAlerts({ ownerFilter, view, month: '6', year: '2026', period: 'FIRST' });
      return alerts.map((alert) => alert.type);
    };
    const adjusted = [
      { fortnight_id: 10, amount: 6000, source: 'job' },
      { fortnight_id: 10, amount: 9000, source: '__OVERRIDE__' },
    ];

    it('the month adds the other quincena: 8,000 of 16,000 is not a high commitment', async () => {
      expect(await alertTypes('month', [...adjusted, { fortnight_id: 11, amount: 7000, source: null }])).toEqual([]);
    });

    it('two adjusted quincenas both count', async () => {
      expect(
        await alertTypes('month', [...adjusted, { fortnight_id: 11, amount: 7000, source: '__OVERRIDE__' }]),
      ).toEqual([]);
    });

    it('a quincena adjusted to zero does not hide the income of the other', async () => {
      expect(
        await alertTypes('month', [
          { fortnight_id: 10, amount: 0, source: '__OVERRIDE__' },
          { fortnight_id: 11, amount: 20000, source: null },
        ]),
      ).toEqual([]);
    });

    it('one quincena is as before: 8,000 of 9,000 is a high commitment', async () => {
      expect(await alertTypes('biweekly', adjusted)).toEqual(['high_commitment']);
    });
  });

  it('overdue alert describes wallet and payroll loan obligations separately', async () => {
    mockQueries.fetchFortnightsCurrent.mockResolvedValue([fortnightCurrent]);
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-06-20T12:00:00.000Z'));
    mockQueries.fetchAlertExpenses.mockResolvedValue([]);
    mockQueries.fetchIncomeCurrent.mockResolvedValue([
      { amount: 5000, source: 'job' },
    ]);
    mockLoanAgg.mockResolvedValue({
      ...emptyLoanAggregate,
      upcoming: [
        {
          id: 1,
          loanId: 10,
          loanName: 'DiDi',
          lender: 'DiDi',
          amount: 200,
          dueDate: '2026-06-10',
          paymentSource: 'WALLET',
          sourceWalletId: 3,
          sourceWalletName: 'BBVA',
        },
        {
          id: 2,
          loanId: 11,
          loanName: 'FONACOT',
          lender: 'Banco',
          amount: 500,
          dueDate: '2026-06-12',
          paymentSource: 'PAYROLL_DEDUCTION',
          sourceWalletId: null,
          sourceWalletName: null,
        },
      ],
    });

    const data = await getAlerts({
      ownerFilter,
      view: 'biweekly',
      month: '6',
      year: '2026',
      period: 'FIRST',
    });

    const overdue = data.alerts.find((a) => a.type === 'overdue');
    expect(overdue?.description).toContain('1 pago a DiDi');
    expect(overdue?.description).toContain('deducción nómina');
    expect(overdue?.target.path).toBe('/monthly/2026/06');
    vi.useRealTimers();
  });

  it('collapses several wallet installments of one lender into 1 pago a X', async () => {
    mockQueries.fetchFortnightsCurrent.mockResolvedValue([fortnightCurrent]);
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-06-20T12:00:00.000Z'));
    mockQueries.fetchAlertExpenses.mockResolvedValue([]);
    mockQueries.fetchIncomeCurrent.mockResolvedValue([
      { amount: 5000, source: 'job' },
    ]);
    mockLoanAgg.mockResolvedValue({
      ...emptyLoanAggregate,
      upcoming: [
        {
          id: 1,
          loanId: 10,
          loanName: 'Celular',
          lender: 'Mercado Libre',
          lenderId: 4,
          amount: 200,
          dueDate: '2026-06-10',
          paymentSource: 'WALLET',
          sourceWalletId: 3,
          sourceWalletName: 'BBVA',
        },
        {
          id: 2,
          loanId: 11,
          loanName: 'Laptop',
          lender: 'MELI',
          lenderId: 4,
          amount: 80,
          dueDate: '2026-06-12',
          paymentSource: 'WALLET',
          sourceWalletId: 3,
          sourceWalletName: 'BBVA',
        },
      ],
    });

    const data = await getAlerts({
      ownerFilter,
      view: 'biweekly',
      month: '6',
      year: '2026',
      period: 'FIRST',
    });

    const overdue = data.alerts.find((alert) => alert.type === 'overdue');
    expect(overdue?.description).toContain('1 pago a Mercado Libre');
    expect(overdue?.description).not.toContain('2 pago');
    expect(overdue?.description.startsWith('1 obligacion')).toBe(true);
    vi.useRealTimers();
  });

  describe('overdue expenses use the day of their quincena', () => {
    afterEach(() => vi.useRealTimers());

    const overdueOn = async (
      today: string,
      dueDay: number | null,
      year: number,
      month: number,
      period: 'FIRST' | 'SECOND',
    ) => {
      vi.useFakeTimers({ toFake: ['Date'], now: new Date(`${today}T18:00:00Z`) });
      mockQueries.fetchFortnightsCurrent.mockResolvedValue([fortnightCurrent]);
      mockQueries.fetchAlertExpenses.mockResolvedValue([
        { amount: 100, is_paid: false, due_day: dueDay, fortnight: { year, month, period } },
      ]);
      const { alerts } = await getAlerts({
        ownerFilter,
        view: 'biweekly',
        year: String(year),
        month: String(month),
        period,
      });
      return alerts.some((alert) => alert.type === 'overdue');
    };

    it.each([
      // [due day, quincena, last day on time, first day late]
      [30, 2026, 7, 'FIRST', '2026-06-30', '2026-07-01'],
      [31, 2026, 7, 'FIRST', '2026-06-30', '2026-07-01'],
      [31, 2027, 1, 'FIRST', '2026-12-31', '2027-01-01'],
      [29, 2027, 3, 'FIRST', '2027-02-28', '2027-03-01'],
      [29, 2028, 3, 'FIRST', '2028-02-29', '2028-03-01'],
      [29, 2026, 7, 'SECOND', '2026-07-29', '2026-07-30'],
      [30, 2026, 7, 'SECOND', '2026-07-30', '2026-07-31'],
      [10, 2026, 7, 'FIRST', '2026-07-10', '2026-07-11'],
      [20, 2026, 7, 'SECOND', '2026-07-20', '2026-07-21'],
    ] as const)('due day %i in %i-%i %s: on time %s, late %s', async (dueDay, year, month, period, onTime, late) => {
      expect(await overdueOn(onTime, dueDay, year, month, period)).toBe(false);
      expect(await overdueOn(late, dueDay, year, month, period)).toBe(true);
    });

    it.each([
      ['day 5 in the 2ª', 5, 'SECOND'],
      ['day 31 in the 2ª of a month with 31', 31, 'SECOND'],
      ['day 20 in the 1ª', 20, 'FIRST'],
      ['no day', null, 'FIRST'],
    ] as const)('%s has no date in its quincena, so it is not late, as in the Panel', async (_when, dueDay, period) => {
      expect(await overdueOn('2026-07-29', dueDay, 2026, 7, period)).toBe(false);
    });
  });
});

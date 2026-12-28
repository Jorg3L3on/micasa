import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { endOfCalendarDay, parseCalendarDate, startOfCalendarDay } from '@/lib/calendar-dates';
import { getCanonicalFortnightBounds } from './budget-period-windows';
import { ensureBudgetPeriodsForMonth } from './budget-period.service';

const mocks = vi.hoisted(() => ({
  fortnightCount: vi.fn(),
  budgetFindMany: vi.fn(),
  fortnightFindMany: vi.fn(),
  fortnightUpdate: vi.fn(),
  budgetPeriodFindMany: vi.fn(),
  budgetPeriodDeleteMany: vi.fn(),
  budgetPeriodFindFirst: vi.fn(),
  budgetPeriodCreate: vi.fn(),
  budgetPeriodUpdate: vi.fn(),
  budgetUpdate: vi.fn(),
  auditLogFindMany: vi.fn(async () => []),
  periodsCreated: vi.fn(),
}));

vi.mock('@/lib/prisma', () => ({
  default: {
    fortnight: {
      count: mocks.fortnightCount,
      findMany: mocks.fortnightFindMany,
      update: mocks.fortnightUpdate,
    },
    budget: {
      findMany: mocks.budgetFindMany,
      update: mocks.budgetUpdate,
    },
    budgetPeriod: {
      findMany: mocks.budgetPeriodFindMany,
      findFirst: mocks.budgetPeriodFindFirst,
      create: mocks.budgetPeriodCreate,
      deleteMany: mocks.budgetPeriodDeleteMany,
      update: mocks.budgetPeriodUpdate,
    },
    auditLog: { findMany: mocks.auditLogFindMany },
    // generatePeriodsForMonth creates what is missing in one transaction.
    $transaction: async (run: (tx: unknown) => Promise<unknown>) =>
      run({
        $queryRaw: vi.fn(),
        budget: {
          findMany: async ({ where }: { where: { id: { in: number[] } } }) =>
            where.id.in.map((id) => ({ id, name: 'Despensa', total_amount: 500, allocations: [] })),
        },
        budgetPeriod: {
          findMany: async () => [],
          createManyAndReturn: async ({ data }: { data: Array<{ budget_id: number }> }) => {
            mocks.periodsCreated(data);
            return data.map((row, index) => ({ id: index + 1, budget_id: row.budget_id }));
          },
        },
        budgetPeriodSnapshot: {
          createManyAndReturn: async ({ data }: { data: Array<{ budget_period_id: number }> }) =>
            data.map((row, index) => ({ id: index + 1, budget_period_id: row.budget_period_id })),
        },
        budgetPeriodSnapshotAllocation: { createMany: vi.fn() },
      }),
  },
}));

const ownerFilter = { user_id: 1, house_id: null } as const;
/** Created long before the months under test, so every window is allowed. */
const created_at = new Date('2026-01-01T12:00:00.000Z');

describe('ensureBudgetPeriodsForMonth', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.budgetPeriodFindFirst.mockResolvedValue(null);
    mocks.budgetPeriodCreate.mockResolvedValue({ id: 1 });
    mocks.fortnightFindMany.mockResolvedValue([]);
    mocks.budgetFindMany.mockResolvedValue([]);
    mocks.budgetPeriodFindMany.mockResolvedValue([]);
    mocks.fortnightUpdate.mockResolvedValue({});
    mocks.budgetPeriodDeleteMany.mockResolvedValue({ count: 0 });
    mocks.budgetPeriodUpdate.mockResolvedValue({});
    mocks.budgetUpdate.mockResolvedValue({});
  });

  it('does nothing when fortnights are missing for the month', async () => {
    mocks.fortnightCount.mockResolvedValue(0);

    await ensureBudgetPeriodsForMonth(ownerFilter, 2026, 6);

    expect(mocks.budgetFindMany).not.toHaveBeenCalled();
    expect(mocks.periodsCreated).not.toHaveBeenCalled();
  });

  it('generates periods when fortnights exist but none overlap the month', async () => {
    mocks.fortnightCount.mockResolvedValue(2);
    // reconcile pass
    mocks.fortnightFindMany
      .mockResolvedValueOnce([
        {
          id: 1,
          period: 'FIRST',
          start_date: startOfCalendarDay('2026-06-01'),
          end_date: endOfCalendarDay('2026-06-15'),
        },
        {
          id: 2,
          period: 'SECOND',
          start_date: startOfCalendarDay('2026-06-16'),
          end_date: endOfCalendarDay('2026-06-30'),
        },
      ])
      // generatePeriodsForMonth pass
      .mockResolvedValueOnce([
        {
          period: 'FIRST',
          start_date: startOfCalendarDay('2026-06-01'),
          end_date: endOfCalendarDay('2026-06-15'),
        },
        {
          period: 'SECOND',
          start_date: startOfCalendarDay('2026-06-16'),
          end_date: endOfCalendarDay('2026-06-30'),
        },
      ]);
    mocks.budgetFindMany
      .mockResolvedValueOnce([]) // reconcile BIWEEKLY
      .mockResolvedValueOnce([]) // reconcile WEEKLY
      .mockResolvedValueOnce([]) // reconcile DAILY
      .mockResolvedValueOnce([]) // reconcile CUSTOM
      .mockResolvedValueOnce([{ id: 10, frequency: 'WEEKLY', created_at }]);

    await ensureBudgetPeriodsForMonth(ownerFilter, 2026, 6);

    expect(mocks.periodsCreated).toHaveBeenCalled();
  });

  it('creates only the periods a budget is missing', async () => {
    mocks.fortnightCount.mockResolvedValue(2);
    mocks.fortnightFindMany.mockResolvedValue([
      { id: 1, period: 'FIRST', ...getCanonicalFortnightBounds(2026, 6, 'FIRST') },
      { id: 2, period: 'SECOND', ...getCanonicalFortnightBounds(2026, 6, 'SECOND') },
    ]);
    mocks.budgetFindMany
      .mockResolvedValueOnce([]) // BIWEEKLY
      .mockResolvedValueOnce([]) // WEEKLY
      .mockResolvedValueOnce([]) // DAILY
      .mockResolvedValueOnce([]) // CUSTOM
      .mockResolvedValueOnce([
        { id: 10, frequency: 'BIWEEKLY', created_at },
        { id: 11, frequency: 'BIWEEKLY', created_at },
      ]);
    mocks.budgetPeriodFindMany.mockResolvedValue([
      { budget_id: 10, ...getCanonicalFortnightBounds(2026, 6, 'FIRST') },
      { budget_id: 10, ...getCanonicalFortnightBounds(2026, 6, 'SECOND') },
      { budget_id: 11, ...getCanonicalFortnightBounds(2026, 6, 'FIRST') },
    ]);

    await ensureBudgetPeriodsForMonth(ownerFilter, 2026, 6);

    expect(mocks.periodsCreated).toHaveBeenCalledTimes(1);
    expect(mocks.periodsCreated).toHaveBeenCalledWith([
      { budget_id: 11, ...getCanonicalFortnightBounds(2026, 6, 'SECOND') },
    ]);
  });

  it('realigns misaligned BIWEEKLY periods to calendar quincenas', async () => {
    mocks.fortnightCount.mockResolvedValue(2);
    mocks.fortnightFindMany.mockResolvedValue([
      {
        id: 1,
        period: 'FIRST',
        // Legacy onboarding: civil days shifted / wrong range
        start_date: new Date('2026-08-01T00:00:00.000Z'),
        end_date: new Date('2026-08-14T00:00:00.000Z'),
      },
      {
        id: 2,
        period: 'SECOND',
        start_date: new Date('2026-08-15T00:00:00.000Z'),
        end_date: new Date('2026-08-31T00:00:00.000Z'),
      },
    ]);
    mocks.budgetFindMany
      .mockResolvedValueOnce([{ id: 10, created_at, recurrent: true }]) // BIWEEKLY
      .mockResolvedValueOnce([]) // WEEKLY
      .mockResolvedValueOnce([]) // DAILY
      .mockResolvedValueOnce([]) // CUSTOM
      .mockResolvedValueOnce([{ id: 10, frequency: 'BIWEEKLY', created_at }]);
    // The aligned ones are gone by the time the missing periods are looked up.
    mocks.budgetPeriodFindMany.mockResolvedValueOnce([
      {
        id: 101,
        start_date: new Date('2026-07-31T18:00:00.000Z'),
        end_date: new Date('2026-08-13T18:00:00.000Z'),
      },
      {
        id: 102,
        start_date: new Date('2026-08-14T18:00:00.000Z'),
        end_date: new Date('2026-08-30T18:00:00.000Z'),
      },
    ]);

    await ensureBudgetPeriodsForMonth(ownerFilter, 2026, 8);

    expect(mocks.fortnightUpdate).toHaveBeenCalled();
    expect(mocks.budgetPeriodDeleteMany).toHaveBeenCalledWith({
      where: { id: { in: [101, 102] } },
    });
    expect(mocks.periodsCreated.mock.calls[0]?.[0]).toHaveLength(2);
  });

  it('dedupes duplicate BIWEEKLY periods for the same quincena without delete-all', async () => {
    mocks.fortnightCount.mockResolvedValue(2);
    mocks.fortnightFindMany.mockResolvedValue([
      {
        id: 1,
        period: 'FIRST',
        start_date: parseCalendarDate('2026-07-31'),
        end_date: parseCalendarDate('2026-08-14'),
      },
      {
        id: 2,
        period: 'SECOND',
        start_date: parseCalendarDate('2026-08-15'),
        end_date: parseCalendarDate('2026-08-30'),
      },
    ]);
    mocks.budgetFindMany
      .mockResolvedValueOnce([{ id: 10, created_at, recurrent: true }]) // BIWEEKLY
      .mockResolvedValueOnce([]) // WEEKLY
      .mockResolvedValueOnce([]) // DAILY
      .mockResolvedValueOnce([]); // CUSTOM
    const first = {
      start_date: parseCalendarDate('2026-07-31'),
      end_date: parseCalendarDate('2026-08-14'),
    };
    const second = {
      start_date: parseCalendarDate('2026-08-15'),
      end_date: parseCalendarDate('2026-08-30'),
    };
    mocks.budgetPeriodFindMany.mockResolvedValue([
      { id: 201, ...first },
      { id: 202, ...first },
      { id: 203, ...second },
      { id: 204, ...second },
    ]);
    mocks.budgetPeriodFindFirst.mockImplementation(async (args?: {
      where?: { start_date?: Date; end_date?: Date };
    }) => {
      const start = args?.where?.start_date?.getTime();
      const end = args?.where?.end_date?.getTime();
      if (start === first.start_date.getTime() && end === first.end_date.getTime()) {
        return { id: 201 };
      }
      if (start === second.start_date.getTime() && end === second.end_date.getTime()) {
        return { id: 203 };
      }
      return null;
    });

    await ensureBudgetPeriodsForMonth(ownerFilter, 2026, 8);

    expect(mocks.budgetPeriodDeleteMany).toHaveBeenCalledWith({
      where: { id: { in: [202, 204] } },
    });
    expect(mocks.periodsCreated).not.toHaveBeenCalled();
  });

  it('canonicalizes misaligned WEEKLY periods that bleed across quincenas', async () => {
    mocks.fortnightCount.mockResolvedValue(2);
    mocks.fortnightFindMany.mockResolvedValue([
      {
        id: 1,
        period: 'FIRST',
        start_date: parseCalendarDate('2026-08-01'),
        end_date: parseCalendarDate('2026-08-15'),
      },
      {
        id: 2,
        period: 'SECOND',
        start_date: parseCalendarDate('2026-08-16'),
        end_date: parseCalendarDate('2026-08-31'),
      },
    ]);
    mocks.budgetFindMany
      .mockResolvedValueOnce([]) // BIWEEKLY
      .mockResolvedValueOnce([{ id: 4 }]) // WEEKLY
      .mockResolvedValueOnce([]) // DAILY
      .mockResolvedValueOnce([]); // CUSTOM
    mocks.budgetPeriodFindMany.mockResolvedValue([
      {
        id: 88,
        start_date: new Date('2026-08-02T00:00:00.000Z'),
        end_date: new Date('2026-08-08T23:59:59.999Z'),
      },
      {
        id: 89,
        start_date: new Date('2026-08-16T00:00:00.000Z'),
        end_date: new Date('2026-08-22T23:59:59.999Z'),
      },
    ]);

    await ensureBudgetPeriodsForMonth(ownerFilter, 2026, 8);

    expect(mocks.budgetPeriodUpdate).toHaveBeenCalled();
    expect(mocks.periodsCreated).not.toHaveBeenCalled();
  });

  describe('writes only when the stored civil days differ', () => {
    // Postgres hands canonical UTC-noon dates back as MX-midnight (06:00Z).
    const mxMidnight = (ymd: string) => new Date(`${ymd}T06:00:00.000Z`);
    const august = [
      {
        id: 1,
        period: 'FIRST',
        start_date: mxMidnight('2026-07-31'),
        end_date: mxMidnight('2026-08-14'),
      },
      {
        id: 2,
        period: 'SECOND',
        start_date: mxMidnight('2026-08-15'),
        end_date: mxMidnight('2026-08-30'),
      },
    ];

    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2026-08-05T18:00:00.000Z'));
      mocks.fortnightCount.mockResolvedValue(2);
      mocks.fortnightFindMany.mockResolvedValue(august);
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('leaves an aligned BIWEEKLY budget and its periods untouched', async () => {
      mocks.budgetFindMany
        .mockResolvedValueOnce([
          { id: 10, created_at, recurrent: true, start_date: mxMidnight('2026-07-31'), end_date: mxMidnight('2026-08-14') },
        ])
        .mockResolvedValue([]);
      mocks.budgetPeriodFindMany.mockResolvedValue([
        { id: 301, start_date: mxMidnight('2026-07-31'), end_date: mxMidnight('2026-08-14') },
        { id: 302, start_date: mxMidnight('2026-08-15'), end_date: mxMidnight('2026-08-30') },
      ]);

      await ensureBudgetPeriodsForMonth(ownerFilter, 2026, 8);

      expect(mocks.fortnightUpdate).not.toHaveBeenCalled();
      expect(mocks.budgetPeriodUpdate).not.toHaveBeenCalled();
      expect(mocks.budgetUpdate).not.toHaveBeenCalled();
      expect(mocks.budgetPeriodDeleteMany).not.toHaveBeenCalled();
      expect(mocks.periodsCreated).not.toHaveBeenCalled();
    });

    it('moves the BIWEEKLY template window when it points at another quincena', async () => {
      mocks.budgetFindMany
        .mockResolvedValueOnce([
          { id: 10, created_at, recurrent: true, start_date: mxMidnight('2026-07-15'), end_date: mxMidnight('2026-07-30') },
        ])
        .mockResolvedValue([]);
      mocks.budgetPeriodFindMany.mockResolvedValue([
        { id: 301, start_date: mxMidnight('2026-07-31'), end_date: mxMidnight('2026-08-14') },
        { id: 302, start_date: mxMidnight('2026-08-15'), end_date: mxMidnight('2026-08-30') },
      ]);

      await ensureBudgetPeriodsForMonth(ownerFilter, 2026, 8);

      expect(mocks.budgetUpdate).toHaveBeenCalledTimes(1);
      expect(mocks.budgetUpdate).toHaveBeenCalledWith({
        where: { id: 10 },
        data: {
          start_date: parseCalendarDate('2026-07-31'),
          end_date: parseCalendarDate('2026-08-14'),
        },
      });
    });

    it('leaves an aligned WEEKLY template untouched and moves a stale one', async () => {
      mocks.budgetFindMany
        .mockResolvedValueOnce([]) // BIWEEKLY
        .mockResolvedValueOnce([
          { id: 20, start_date: mxMidnight('2026-08-02'), end_date: mxMidnight('2026-08-08') },
          { id: 21, start_date: mxMidnight('2026-07-26'), end_date: mxMidnight('2026-08-01') },
        ])
        .mockResolvedValue([]);
      mocks.budgetPeriodFindMany.mockResolvedValue([
        { id: 401, start_date: mxMidnight('2026-08-02'), end_date: mxMidnight('2026-08-08') },
      ]);

      await ensureBudgetPeriodsForMonth(ownerFilter, 2026, 8);

      expect(mocks.budgetPeriodUpdate).not.toHaveBeenCalled();
      expect(mocks.budgetUpdate).toHaveBeenCalledTimes(1);
      expect(mocks.budgetUpdate).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 21 } }),
      );
    });
  });
});

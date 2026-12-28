import { describe, expect, it } from 'vitest';
import { endOfCalendarDay, formatCalendarDate, startOfCalendarDay } from '@/lib/calendar-dates';
import {
  expenseEffectiveDate,
  whereExpenseEffectiveBetween,
} from '@/lib/finance/expense-effective-date';

/** What Prisma returns for a `created_at` column holding this Mexico City wall clock. */
const stored = (wallClock: string) => new Date(`${wallClock}Z`);

describe('expenseEffectiveDate', () => {
  it.each(['00:00:00.000', '02:00:00.000', '05:59:59.999', '06:00:00.000', '12:00:00.000', '23:59:59.999'])(
    'keeps an expense created at %s on its own day',
    (time) => {
      const expense = { payment_date: null, created_at: stored(`2026-10-05T${time}`) };
      expect(formatCalendarDate(expenseEffectiveDate(expense))).toBe('2026-10-05');
    },
  );

  it('keeps the day under the old daylight saving time', () => {
    const expense = { payment_date: null, created_at: stored('2021-07-05T00:30:00.000') };
    expect(expenseEffectiveDate(expense).toISOString()).toBe('2021-07-05T05:30:00.000Z');
  });

  it('uses payment_date as it is stored, and accepts serialized dates', () => {
    const created_at = '2026-10-05T02:00:00.000Z';
    expect(expenseEffectiveDate({ payment_date: '2026-10-03T06:00:00.000Z', created_at }).toISOString()).toBe(
      '2026-10-03T06:00:00.000Z',
    );
    expect(expenseEffectiveDate({ payment_date: null, created_at }).toISOString()).toBe('2026-10-05T08:00:00.000Z');
  });
});

describe('whereExpenseEffectiveBetween', () => {
  it('compares payment_date with instants and created_at with the wall clock', () => {
    const from = startOfCalendarDay('2026-10-05');
    const to = endOfCalendarDay('2026-10-05');
    expect(whereExpenseEffectiveBetween(from, to)).toEqual({
      OR: [
        { payment_date: { gte: from, lte: to } },
        {
          AND: [
            { payment_date: null },
            { created_at: { gte: stored('2026-10-05T00:00:00.000'), lte: stored('2026-10-05T23:59:59.999') } },
          ],
        },
      ],
    });
  });
});

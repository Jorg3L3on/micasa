import { describe, expect, it } from 'vitest';
import { formatCalendarDate, parseCalendarDate } from '@/lib/calendar-dates';
import {
  asOfForCardInFortnight,
  asOfForDueInMonth,
  isStalePastDueGap,
} from '@/lib/finance/card-obligation-cycle';
import { resolveCreditCardStatementWindow } from '@/lib/finance/card-statement-obligation';
import { getCalendarFortnightRefForYmd, getDaysInCalendarMonth, shiftCalendarMonth } from '@/lib/fortnight-calendar';
import { canAdvanceToNextCreditCardCycle } from '@/lib/finance/credit-card-cycle-types';

describe('planner cycle selection', () => {
  const today = parseCalendarDate('2026-05-20');

  it('drops a past-due gap once the next cycle is the live one', () => {
    expect(
      isStalePastDueGap({
        statementDueDate: '2026-05-08',
        cutoffDay: 15,
        dueDay: 8,
        plannerStatus: 'falta_dato',
        periodObligation: { confidence: 'missing' },
        today,
      }),
    ).toBe(true);
  });

  it('keeps a past-due cycle that already has a payment', () => {
    expect(
      isStalePastDueGap({
        statementDueDate: '2026-05-08',
        cutoffDay: 15,
        dueDay: 8,
        plannerStatus: 'pagado',
        paymentsAppliedToFortnight: 100,
        today,
      }),
    ).toBe(false);
  });

  it('drops a past cycle with nothing recorded, and keeps a declared $0', () => {
    const empty = {
      statementDueDate: '2026-05-08',
      cutoffDay: 15,
      dueDay: 8,
      plannerStatus: 'sin_cargo',
      obligationAmountSource: 'none',
      periodObligation: { confidence: 'exact' },
      today,
    };
    expect(isStalePastDueGap(empty)).toBe(true);
    expect(isStalePastDueGap({ ...empty, declaredZero: true })).toBe(false);
    expect(isStalePastDueGap({ ...empty, obligationAmountSource: 'import' })).toBe(false);
  });

  it('reads the same window statement view uses for the open cycle', () => {
    const asOf = asOfForDueInMonth(2026, 6, 15, 8);
    const selected = resolveCreditCardStatementWindow(asOf, 15, 8);
    const live = resolveCreditCardStatementWindow(today, 15, 8);
    expect(formatCalendarDate(selected.statementEnd)).toBe(
      formatCalendarDate(live.statementEnd),
    );
    expect(formatCalendarDate(selected.statementDueDate)).toBe('2026-06-08');
  });
});

describe('next cycle control', () => {
  it('stays enabled on the current cycle when a next cycle can be anchored', () => {
    expect(canAdvanceToNextCreditCardCycle('2026-06-15')).toBe(true);
    expect(canAdvanceToNextCreditCardCycle('')).toBe(false);
    expect(canAdvanceToNextCreditCardCycle(null)).toBe(false);
  });
});

describe('statement of a quincena', () => {
  it('every cutoff and due day, 2027 to 2029: one per month, in the quincena of its date', () => {
    const months = Array.from({ length: 36 }, (_, index) => shiftCalendarMonth(2027, 1, index));
    const wrong: string[] = [];
    for (let cutoffDay = 1; cutoffDay <= 31; cutoffDay += 1) {
      for (let dueDay = 1; dueDay <= 31; dueDay += 1) {
        const dues: string[] = [];
        const cutoffs = new Set<string>();
        for (const { year, month } of months) {
          for (const period of ['FIRST', 'SECOND'] as const) {
            const asOf = asOfForCardInFortnight({ year, month, period }, cutoffDay, dueDay);
            if (asOf == null) continue;
            const window = resolveCreditCardStatementWindow(asOf, cutoffDay, dueDay);
            const due = formatCalendarDate(window.statementDueDate);
            const ref = getCalendarFortnightRefForYmd(due);
            if (ref.year !== year || ref.month !== month || ref.period !== period) {
              wrong.push(`${cutoffDay}/${dueDay} ${year}-${month}-${period}: ${due}`);
            }
            dues.push(due);
            cutoffs.add(formatCalendarDate(window.statementEnd));
          }
        }
        // First and last civil month can be cut by the edges of the range.
        const expected = months
          .map(({ year, month }) =>
            [year, month, Math.min(dueDay, getDaysInCalendarMonth(year, month))]
              .map((part) => String(part).padStart(2, '0'))
              .join('-'),
          )
          .slice(0, -1);
        const inRange = dues.filter((due) => due >= '2027-01-01' && due < '2029-12-01');
        if (inRange.join() !== expected.join() || cutoffs.size !== dues.length) {
          wrong.push(`${cutoffDay}/${dueDay}: ${inRange.join()}`);
        }
      }
    }
    expect(wrong).toEqual([]);
  });
});

import { describe, expect, it } from 'vitest';
import { parseCalendarDate } from '@/lib/calendar-dates';
import type { BudgetFrequency } from '@/schemas/budget.schema';
import { computeBudgetWindows } from './budget-period.service';
import {
  findCancellation,
  getCanonicalFortnightBounds,
  windowsSinceCreation,
  windowsWhileRepeating,
  canonicalizeWeeklyPeriod,
  canonicalizeDailyPeriod,
  canonicalizeCustomPeriod,
  computeBudgetPeriodWindowsForFortnight,
} from './budget-period-windows';

const juneFirstFortnight = {
  start_date: parseCalendarDate('2026-05-31'),
  end_date: parseCalendarDate('2026-06-14'),
};

const juneSecondFortnight = {
  start_date: parseCalendarDate('2026-06-15'),
  end_date: parseCalendarDate('2026-06-29'),
};

const febSecondFortnight = {
  start_date: parseCalendarDate('2026-02-15'),
  end_date: parseCalendarDate('2026-02-27'),
};

describe('computeBudgetWindows – CUSTOM', () => {
  it('returns no windows', () => {
    expect(computeBudgetWindows('CUSTOM', juneFirstFortnight)).toEqual([]);
  });
});

describe('computeBudgetWindows – BIWEEKLY', () => {
  it('returns one window matching the full fortnight', () => {
    const [w] = computeBudgetWindows('BIWEEKLY', juneFirstFortnight);
    expect(w.start_date).toEqual(juneFirstFortnight.start_date);
    expect(w.end_date).toEqual(juneFirstFortnight.end_date);
  });
});

describe('computeBudgetWindows – WEEKLY', () => {
  it('FIRST fortnight: full Sun–Sat weeks overlapping payday FIRST (not clipped)', () => {
    const windows = computeBudgetWindows('WEEKLY', juneFirstFortnight);
    expect(windows).toHaveLength(3);
    // May 31 2026 is Sunday → week May 31–Jun 6 overlaps
    expect(windows[0].start_date).toEqual(parseCalendarDate('2026-05-31'));
    expect(windows[0].end_date).toEqual(parseCalendarDate('2026-06-06'));
    expect(windows[1].start_date).toEqual(parseCalendarDate('2026-06-07'));
    expect(windows[1].end_date).toEqual(parseCalendarDate('2026-06-13'));
    expect(windows[2].start_date).toEqual(parseCalendarDate('2026-06-14'));
    expect(windows[2].end_date).toEqual(parseCalendarDate('2026-06-20'));
  });

  it('SECOND fortnight (31-day month): last week may extend past month end', () => {
    const windows = computeBudgetWindows('WEEKLY', juneSecondFortnight);
    expect(windows.at(-1)?.end_date).toEqual(parseCalendarDate('2026-07-04'));
  });

  it('SECOND fortnight (28-day month): last week may extend past month end', () => {
    const windows = computeBudgetWindows('WEEKLY', febSecondFortnight);
    expect(windows.at(-1)?.end_date).toEqual(parseCalendarDate('2026-02-28'));
  });
});

describe('computeBudgetWindows – DAILY', () => {
  it('generates one window per civil day in the fortnight', () => {
    const windows = computeBudgetWindows('DAILY', juneFirstFortnight);
    expect(windows).toHaveLength(15);
    expect(windows[0].start_date).toEqual(parseCalendarDate('2026-05-31'));
    expect(windows[0].end_date).toEqual(parseCalendarDate('2026-05-31'));
    expect(windows[14].start_date).toEqual(parseCalendarDate('2026-06-14'));
  });

  it('SECOND fortnight 30-day month: 15 windows (15–29)', () => {
    const windows = computeBudgetWindows('DAILY', juneSecondFortnight);
    expect(windows).toHaveLength(15);
    expect(windows[0].start_date).toEqual(parseCalendarDate('2026-06-15'));
  });
});

describe('canonicalizeWeeklyPeriod', () => {
  it('snaps an 8-day timezone artifact onto the Sun–Sat week of its end day', () => {
    // Corrupted Aug 1–8 (8 days) that was meant to be Aug 2–8
    const canonical = canonicalizeWeeklyPeriod({
      start_date: new Date('2026-08-02T00:00:00.000Z'),
      end_date: new Date('2026-08-08T23:59:59.999Z'),
    });
    expect(canonical.start_date).toEqual(parseCalendarDate('2026-08-02'));
    expect(canonical.end_date).toEqual(parseCalendarDate('2026-08-08'));
  });

  it('expands a clipped stub to the full calendar week', () => {
    const canonical = canonicalizeWeeklyPeriod({
      start_date: parseCalendarDate('2026-08-30'),
      end_date: parseCalendarDate('2026-08-31'),
    });
    expect(canonical.start_date).toEqual(parseCalendarDate('2026-08-30'));
    expect(canonical.end_date).toEqual(parseCalendarDate('2026-09-05'));
  });
});

describe('canonicalizeDailyPeriod / canonicalizeCustomPeriod', () => {
  it('collapses a DAILY period onto a single UTC-noon civil day', () => {
    const canonical = canonicalizeDailyPeriod({
      start_date: parseCalendarDate('2026-08-02'),
      end_date: parseCalendarDate('2026-08-02'),
    });
    expect(canonical.start_date).toEqual(parseCalendarDate('2026-08-02'));
    expect(canonical.end_date).toEqual(parseCalendarDate('2026-08-02'));
  });

  it('rewrites CUSTOM range endpoints with parseCalendarDate', () => {
    const canonical = canonicalizeCustomPeriod({
      start_date: parseCalendarDate('2026-08-10'),
      end_date: parseCalendarDate('2026-08-20'),
    });
    expect(canonical.start_date).toEqual(parseCalendarDate('2026-08-10'));
    expect(canonical.end_date).toEqual(parseCalendarDate('2026-08-20'));
  });
});

describe('computeBudgetPeriodWindowsForFortnight WEEKLY August', () => {
  it('does not clip the partial first day of August into a 1-day stub', () => {
    const windows = computeBudgetPeriodWindowsForFortnight('WEEKLY', {
      start_date: parseCalendarDate('2026-08-01'),
      end_date: parseCalendarDate('2026-08-15'),
    });
    expect(windows[0]).toEqual({
      start_date: parseCalendarDate('2026-07-26'),
      end_date: parseCalendarDate('2026-08-01'),
    });
  });
});

describe('windowsSinceCreation', () => {
  const october = [
    getCanonicalFortnightBounds(2026, 10, 'FIRST'),
    getCanonicalFortnightBounds(2026, 10, 'SECOND'),
  ];
  const november = getCanonicalFortnightBounds(2026, 11, 'FIRST');
  /** `created_at` holds the Mexico City wall clock in its UTC parts. */
  const storedAt = (wallClock: string) => new Date(`${wallClock}.000Z`);

  it('keeps the quincena of the creation day and later ones', () => {
    const windows = [...october, november];
    expect(windowsSinceCreation(windows, storedAt('2026-10-15T00:30:00'))).toEqual([
      october[1],
      november,
    ]);
    expect(windowsSinceCreation(windows, storedAt('2026-10-14T23:30:00'))).toEqual(windows);
  });

  it('the last day of a month starts in the 1ª of the next one', () => {
    expect(
      windowsSinceCreation([...october, november], storedAt('2026-10-31T00:30:00')),
    ).toEqual([november]);
  });
});

describe('windowsWhileRepeating', () => {
  const months = [9, 10, 11].flatMap((month) => [
    getCanonicalFortnightBounds(2026, month, 'FIRST'),
    getCanonicalFortnightBounds(2026, month, 'SECOND'),
  ]);
  const change = { before: {}, after: {}, startYmd: null, frequencyChanged: false };

  it('keeps every window of a budget that never changed', () => {
    expect(windowsWhileRepeating(months, [])).toEqual(months);
  });

  it('drops only the windows inside a pause', () => {
    const changes = [
      { ...change, ymd: '2026-09-20', before: { active: true }, after: { active: false } },
      {
        ...change,
        ymd: '2026-11-03',
        before: { active: false },
        after: { active: true },
        startYmd: '2026-11-15',
      },
    ];
    expect(windowsWhileRepeating(months, changes)).toEqual([
      months[0],
      months[1],
      months[5],
    ]);
  });

  it('starts a budget that did not repeat at the period it began to', () => {
    const changes = [
      { ...change, ymd: '2026-10-20', before: { recurrent: false }, after: { recurrent: true } },
    ];
    expect(windowsWhileRepeating(months, changes)).toEqual(months.slice(3));
  });
});

describe('findCancellation', () => {
  const period = {
    start_date: parseCalendarDate('2026-09-03'),
    end_date: parseCalendarDate('2026-09-20'),
  };
  const change = (ymd: string, active: boolean, startYmd: string | null = null) => ({
    ymd,
    before: { active: !active },
    after: { active },
    frequencyChanged: false,
    startYmd,
  });
  const recurrentChange = (ymd: string, recurrent: boolean) => ({
    ymd,
    before: { recurrent: !recurrent },
    after: { recurrent },
    frequencyChanged: false,
    startYmd: null,
  });

  it.each([
    ['no changes', [], null],
    ['cancelled midway', [change('2026-09-10', false)], '2026-09-10'],
    ['cancelled on its last day', [change('2026-09-20', false)], '2026-09-20'],
    ['deactivated after it ended', [change('2026-09-21', false)], null],
    ['resumed inside it', [change('2026-09-10', false), change('2026-09-12', true)], null],
    ['resumed after it ended', [change('2026-09-10', false), change('2026-09-25', true)], '2026-09-10'],
    [
      'resumed inside it but from a later period',
      [change('2026-09-10', false), change('2026-09-12', true, '2026-09-30')],
      '2026-09-10',
    ],
    [
      'cancelled twice',
      [change('2026-09-10', false), change('2026-09-12', true), change('2026-09-15', false)],
      '2026-09-15',
    ],
    [
      'paused while it still repeated, made one-time later',
      [change('2026-09-10', false), recurrentChange('2026-09-12', false)],
      null,
    ],
  ])('%s', (_case, changes, expected) => {
    const budget = { recurrent: false, frequency: 'CUSTOM' as const };
    expect(findCancellation(period, changes, budget)?.ymd ?? null).toBe(expected);
  });

  describe('made to repeat after it was cancelled', () => {
    const cancelled = change('2026-09-10', false);
    /** The edit that makes it repeat, while it is still cancelled. */
    const repeat = (from: BudgetFrequency, to: BudgetFrequency) => ({
      ymd: '2026-09-12',
      before: { recurrent: false, ...(from !== to && { frequency: from }) },
      after: { recurrent: true, ...(from !== to && { frequency: to }) },
      frequencyChanged: from !== to,
      startYmd: null,
    });

    it('stays cancelled while it is off, and when it comes back inside the old dates', () => {
      const budget = { recurrent: true, frequency: 'WEEKLY' as const };
      const edited = [cancelled, repeat('CUSTOM', 'WEEKLY')];
      expect(findCancellation(period, edited, budget)).toEqual({
        ymd: '2026-09-10',
        frequency: 'CUSTOM',
        repeatsSince: null,
      });
      expect(
        findCancellation(period, [...edited, change('2026-09-12', true, '2026-09-06')], budget),
      ).toEqual({ ymd: '2026-09-10', frequency: 'CUSTOM', repeatsSince: '2026-09-12' });
    });

    it('is undone for a period the repeating budget also has', () => {
      const week = {
        start_date: parseCalendarDate('2026-09-06'),
        end_date: parseCalendarDate('2026-09-12'),
      };
      const changes = [cancelled, repeat('WEEKLY', 'WEEKLY'), change('2026-09-12', true)];
      const budget = { recurrent: true, frequency: 'WEEKLY' as const };
      expect(findCancellation(week, changes, budget)).toBeNull();
      // Back a week later, the old week stays as it was.
      const later = [cancelled, repeat('WEEKLY', 'WEEKLY'), change('2026-09-14', true)];
      expect(findCancellation(week, later, budget)?.ymd).toBe('2026-09-10');
    });
  });
});

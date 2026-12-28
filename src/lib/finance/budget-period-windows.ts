import {
  addCalendarDays,
  endOfCalendarDay,
  formatCalendarDate,
  fromDatabaseTimestamp,
  parseCalendarDate,
  startOfCalendarDay,
} from '@/lib/calendar-dates';
import {
  getCalendarFortnightRefForYmd,
  getFortnightYmdBounds,
  type CalendarFortnightPeriod,
} from '@/lib/fortnight-calendar';
import type { BudgetFrequency } from '@/schemas/budget.schema';
import type { DateRange } from '@/lib/finance/budget-period-spend';

/** Civil YYYY-MM-DD in Mexico City for stored budget timestamps. */
export function readWallClockYmd(date: Date): string {
  return formatCalendarDate(date);
}

function calendarDayRange(ymd: string): DateRange {
  const day = parseCalendarDate(ymd);
  return {
    start_date: day,
    end_date: day,
  };
}

function enumerateCalendarDays(startYmd: string, endYmd: string): string[] {
  const days: string[] = [];
  let cursor = startYmd;
  while (cursor <= endYmd) {
    days.push(cursor);
    cursor = addCalendarDays(cursor, 1);
  }
  return days;
}

function calendarWeekStartYmd(ymd: string): string {
  const [year, month, day] = ymd.split('-').map(Number);
  const dayOfWeek = new Date(Date.UTC(year, month - 1, day, 12)).getUTCDay();
  return addCalendarDays(ymd, -dayOfWeek);
}

/** Calendar weeks (Sun–Sat) overlapping a civil-day range. */
export function calendarWeeksOverlappingRange(
  startYmd: string,
  endYmd: string,
): DateRange[] {
  const windows: DateRange[] = [];
  let weekStart = calendarWeekStartYmd(startYmd);

  while (weekStart <= endYmd) {
    const weekEnd = addCalendarDays(weekStart, 6);
    if (weekEnd >= startYmd) {
      // Store as UTC noon so PG `timestamp` round-trips keep civil days stable.
      windows.push({
        start_date: parseCalendarDate(weekStart),
        end_date: parseCalendarDate(weekEnd),
      });
    }
    weekStart = addCalendarDays(weekStart, 7);
  }

  return windows;
}

/**
 * Period windows for recurrent roll-forward inside one fortnight row.
 * DAILY → one period per civil day; WEEKLY → full Sun–Sat weeks (not clipped);
 * BIWEEKLY → full fortnight.
 *
 * WEEKLY periods are stored as full calendar weeks so panel day-proration uses
 * a 7-day denominator. Clipping stubs to the fortnight made ratio=1 and, with
 * timezone-unsafe encodings, produced 8-day “weeks” that bled across quincenas.
 */
export function computeBudgetPeriodWindowsForFortnight(
  frequency: BudgetFrequency,
  fortnight: DateRange,
): DateRange[] {
  const fnStartYmd = readWallClockYmd(fortnight.start_date);
  const fnEndYmd = readWallClockYmd(fortnight.end_date);

  switch (frequency) {
    case 'DAILY':
      return enumerateCalendarDays(fnStartYmd, fnEndYmd).map(calendarDayRange);

    case 'WEEKLY':
      return calendarWeeksOverlappingRange(fnStartYmd, fnEndYmd);

    case 'BIWEEKLY':
      return [
        {
          start_date: fortnight.start_date,
          end_date: fortnight.end_date,
        },
      ];

    case 'CUSTOM':
      return [];
  }
}

/**
 * Windows a budget may fill in by itself: the period of the day it was created
 * and later ones. Opening an earlier month must not invent periods from before
 * the budget existed (MIC-24). `createdAt` is `Budget.created_at` as stored.
 */
export function windowsSinceCreation(
  windows: DateRange[],
  createdAt: Date,
): DateRange[] {
  const createdYmd = formatCalendarDate(fromDatabaseTimestamp(createdAt));
  return windows.filter((window) => readWallClockYmd(window.end_date) >= createdYmd);
}

/** One change of `active`, `recurrent` or `frequency` in the audit log of a budget. */
export type BudgetScheduleChange = {
  /** Civil day of the change. */
  ymd: string;
  before: { active?: boolean; recurrent?: boolean; frequency?: BudgetFrequency };
  after: { active?: boolean; recurrent?: boolean; frequency?: BudgetFrequency };
  frequencyChanged: boolean;
  /** First day of the period the budget resumed at, when the change moved it. */
  startYmd: string | null;
};

/**
 * Drops the windows that fall entirely while the budget was paused or did not
 * repeat: pausing deletes its future periods, and resuming must not bring back
 * the ones in between. Windows from before a change of frequency are dropped
 * too: that time was budgeted with the old one. `changes` go from oldest to
 * newest.
 */
export function windowsWhileRepeating(
  windows: DateRange[],
  changes: BudgetScheduleChange[],
): DateRange[] {
  const state = {
    active: changes.find((c) => c.before.active !== undefined)?.before.active ?? true,
    recurrent: changes.find((c) => c.before.recurrent !== undefined)?.before.recurrent ?? true,
  };
  /** Exclusive on both ends; '' is before any date. */
  const stopped: Array<{ after: string; until: string }> = [];
  const frequencyChange = lastFrequencyChange(changes);
  if (frequencyChange) {
    stopped.push({ after: '', until: frequencyChange.startYmd ?? frequencyChange.ymd });
  }
  let stoppedOn = state.active && state.recurrent ? null : '';
  for (const change of changes) {
    Object.assign(state, change.after);
    const repeating = state.active && state.recurrent;
    if (!repeating) {
      stoppedOn ??= change.ymd;
    } else if (stoppedOn !== null) {
      stopped.push({ after: stoppedOn, until: change.startYmd ?? change.ymd });
      stoppedOn = null;
    }
  }
  if (stopped.length === 0) return windows;
  return windows.filter((window) => {
    const start = readWallClockYmd(window.start_date);
    const end = readWallClockYmd(window.end_date);
    return !stopped.some((gap) => start > gap.after && end < gap.until);
  });
}

/** How a one-time budget was cancelled before the last day of a period. */
export type BudgetCancellation = {
  /** The day it was cancelled: the period ends there. */
  ymd: string;
  /** The budget's frequency that day. */
  frequency: BudgetFrequency;
  /** The day the budget came back as a repeating one, if it did. */
  repeatsSince: string | null;
};

/**
 * How a one-time budget was cancelled inside `period`, or null if the period
 * ran to its end. A repeating budget is paused instead, and its period in
 * progress runs on. Resuming at or before the last day undoes it. If the budget
 * was made to repeat meanwhile, that is only so for a period the new frequency
 * also has; any other one stays cancelled. `changes` go from oldest to newest;
 * `budget` has the values of today.
 */
export function findCancellation(
  period: DateRange,
  changes: BudgetScheduleChange[],
  budget: { recurrent: boolean; frequency: BudgetFrequency },
): BudgetCancellation | null {
  const end = readWallClockYmd(period.end_date);
  let repeats =
    changes.find((c) => c.before.recurrent !== undefined)?.before.recurrent ?? budget.recurrent;
  let frequency =
    changes.find((c) => c.before.frequency !== undefined)?.before.frequency ?? budget.frequency;
  let active = changes.find((c) => c.before.active !== undefined)?.before.active ?? true;
  let cancelled: BudgetCancellation | null = null;
  for (const change of changes) {
    repeats = change.after.recurrent ?? repeats;
    frequency = change.after.frequency ?? frequency;
    active = change.after.active ?? active;
    if (change.after.active === false && !repeats && change.ymd <= end) {
      cancelled ??= { ymd: change.ymd, frequency, repeatsSince: null };
    } else if (
      change.after.active &&
      (change.startYmd ?? change.ymd) <= end &&
      (!repeats || periodFitsFrequency(period, frequency))
    ) {
      cancelled = null;
    }
    if (cancelled && active && repeats) cancelled.repeatsSince ??= change.ymd;
  }
  return cancelled;
}

/**
 * The change that put the current frequency to work, or null if it never
 * changed. One made while the budget was paused applies when it resumes.
 * `changes` go from oldest to newest.
 */
export function lastFrequencyChange(
  changes: BudgetScheduleChange[],
): BudgetScheduleChange | null {
  let active = changes.find((c) => c.before.active !== undefined)?.before.active ?? true;
  let waiting = false;
  let last: BudgetScheduleChange | null = null;
  for (const change of changes) {
    active = change.after.active ?? active;
    waiting ||= change.frequencyChanged;
    if (waiting && active) {
      last = change;
      waiting = false;
    }
  }
  return last;
}

/** Payday-aligned fortnight bounds for a named month (query-inclusive encoding). */
export function getCalendarFortnightBoundsForMonth(
  year: number,
  month: number,
): { first: DateRange; second: DateRange } {
  const first = getFortnightYmdBounds(year, month, 'FIRST');
  const second = getFortnightYmdBounds(year, month, 'SECOND');

  return {
    first: {
      start_date: startOfCalendarDay(first.startYmd),
      end_date: endOfCalendarDay(first.endYmd),
    },
    second: {
      start_date: startOfCalendarDay(second.startYmd),
      end_date: endOfCalendarDay(second.endYmd),
    },
  };
}

/**
 * Canonical civil-day bounds for one fortnight, stored as UTC noon
 * (`parseCalendarDate`) so PostgreSQL `timestamp` round-trips keep the same
 * Mexico City calendar day. Prefer this for Fortnight / BudgetPeriod rows.
 * Use `getCalendarFortnightBoundsForMonth` for inclusive query scopes.
 *
 * FIRST: last day of previous month through the 14th.
 * SECOND: the 15th through the penultimate day.
 */
export function getCanonicalFortnightBounds(
  year: number,
  month: number,
  period: CalendarFortnightPeriod,
): DateRange {
  const { startYmd, endYmd } = getFortnightYmdBounds(year, month, period);
  return {
    start_date: parseCalendarDate(startYmd),
    end_date: parseCalendarDate(endYmd),
  };
}

/** True when period civil days match the window (ignores time-of-day encoding). */
export function periodMatchesCalendarWindow(
  period: DateRange,
  window: DateRange,
): boolean {
  return (
    readWallClockYmd(period.start_date) === readWallClockYmd(window.start_date) &&
    readWallClockYmd(period.end_date) === readWallClockYmd(window.end_date)
  );
}

/**
 * Snap a WEEKLY period onto the Sun–Sat week that contains its end day.
 * Fixes 8-day artifacts from timezone-unsafe startOf/endOf encodings and
 * clipped stubs so day-proration uses a 7-day denominator.
 */
export function canonicalizeWeeklyPeriod(period: DateRange): DateRange {
  const endYmd = readWallClockYmd(period.end_date);
  const weekStart = calendarWeekStartYmd(endYmd);
  const weekEnd = addCalendarDays(weekStart, 6);
  return {
    start_date: parseCalendarDate(weekStart),
    end_date: parseCalendarDate(weekEnd),
  };
}

/** Rewrite a single civil day with UTC-noon encoding (DAILY periods). */
export function canonicalizeDailyPeriod(period: DateRange): DateRange {
  const ymd = readWallClockYmd(period.start_date);
  const day = parseCalendarDate(ymd);
  return { start_date: day, end_date: day };
}

/** Rewrite an arbitrary range's endpoints with UTC-noon encoding (CUSTOM). */
export function canonicalizeCustomPeriod(period: DateRange): DateRange {
  return {
    start_date: parseCalendarDate(readWallClockYmd(period.start_date)),
    end_date: parseCalendarDate(readWallClockYmd(period.end_date)),
  };
}

/**
 * True when a period is one the frequency produces: a day, a Sunday-to-Saturday
 * week or a quincena. Any range can be CUSTOM.
 */
export function periodFitsFrequency(period: DateRange, frequency: BudgetFrequency): boolean {
  switch (frequency) {
    case 'DAILY':
      return periodMatchesCalendarWindow(period, canonicalizeDailyPeriod(period));
    case 'WEEKLY':
      return periodMatchesCalendarWindow(period, canonicalizeWeeklyPeriod(period));
    case 'BIWEEKLY': {
      const ref = getCalendarFortnightRefForYmd(readWallClockYmd(period.start_date));
      return periodMatchesCalendarWindow(
        period,
        getCanonicalFortnightBounds(ref.year, ref.month, ref.period),
      );
    }
    case 'CUSTOM':
      return true;
  }
}

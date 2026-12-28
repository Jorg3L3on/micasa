import prisma from '@/lib/prisma';
import {
  addCalendarDays,
  calendarDayRange,
  endOfCalendarDay,
  formatCalendarDate,
  fromDatabaseTimestamp,
  startOfCalendarDay,
  todayCalendarDate,
} from '@/lib/calendar-dates';
import { getCalendarFortnightRefForYmd, getNextCalendarFortnight } from '@/lib/fortnight-calendar';
import type { OwnerFilter } from '@/lib/server/get-owner-context';
import { ANY_WALLET_LABEL, type BudgetFrequency } from '@/schemas/budget.schema';
import { whereExcludeCreditInstallments } from '@/lib/finance/expense-planning-scope';
import { expenseEffectiveDate } from '@/lib/finance/expense-effective-date';
import {
  computePeriodSpendByAllocations,
  type DateRange,
} from '@/lib/finance/budget-period-spend';
import {
  computeBudgetPeriodWindowsForFortnight,
  getCalendarFortnightBoundsForMonth,
  getCanonicalFortnightBounds,
  periodMatchesCalendarWindow,
  canonicalizeWeeklyPeriod,
  canonicalizeDailyPeriod,
  canonicalizeCustomPeriod,
  calendarWeeksOverlappingRange,
  lastFrequencyChange,
  periodFitsFrequency,
  readWallClockYmd,
  windowsSinceCreation,
  windowsWhileRepeating,
  type BudgetScheduleChange,
} from '@/lib/finance/budget-period-windows';
import { DomainError } from '@/lib/finance/domain-error';
import {
  applyFortnightAdjustment,
  remainingReserve,
  type FortnightAdjustmentInput,
} from '@/lib/finance/budget-fortnight-effective';

export { computeBudgetPeriodWindowsForFortnight as computeBudgetWindows } from '@/lib/finance/budget-period-windows';

/**
 * True when a stored range already covers `window`'s civil days. Postgres
 * `timestamp` round-trips turn UTC-noon into MX-midnight, so exact timestamps
 * never match and an exact comparison rewrote the same days on every load.
 */
function storedRangeMatches(
  stored: { start_date: Date | null; end_date: Date | null },
  window: DateRange,
): boolean {
  if (!stored.start_date || !stored.end_date) return false;
  return periodMatchesCalendarWindow(
    { start_date: stored.start_date, end_date: stored.end_date },
    window,
  );
}

/** Coalesce concurrent ensureBudgetPeriodsForMonth calls in the same process. */
const ensureBudgetPeriodsInflight = new Map<string, Promise<void>>();

function isPrismaForeignKeyError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error != null &&
    'code' in error &&
    (error as { code?: string }).code === 'P2003'
  );
}

type SnapshotBudget = {
  name: string;
  total_amount: unknown;
  allocations: Array<{
    wallet: { id: number; name: string } | null;
    category: { id: number; name: string; icon: string | null };
    amount: unknown;
  }>;
};

type SnapshotTx = {
  budgetPeriod: {
    findUnique: (args: {
      where: { id: number };
      select: { id: true };
    }) => Promise<{ id: number } | null>;
  };
  budgetPeriodSnapshot: {
    upsert: (args: {
      where: { budget_period_id: number };
      update: { budget_name: string; total_amount: unknown };
      create: {
        budget_period_id: number;
        budget_name: string;
        total_amount: unknown;
      };
    }) => Promise<{ id: number }>;
  };
  budgetPeriodSnapshotAllocation: {
    deleteMany: (args: { where: { snapshot_id: number } }) => Promise<unknown>;
    createMany: (args: {
      data: Array<{
        snapshot_id: number;
        wallet_id: number | null;
        wallet_name: string;
        category_id: number;
        category_name: string;
        category_icon: string | null;
        allocated_amount: unknown;
      }>;
    }) => Promise<unknown>;
  };
};

async function loadBudgetForSnapshot(budgetId: number): Promise<SnapshotBudget | null> {
  if (!prisma.budget || typeof prisma.budget.findUnique !== 'function') return null;
  return prisma.budget.findUnique({
    where: { id: budgetId },
    include: {
      allocations: {
        include: {
          wallet: { select: { id: true, name: true } },
          category: { select: { id: true, name: true, icon: true } },
        },
      },
    },
  });
}

function snapshotAllocationRows<Amount>(
  snapshotId: number,
  budget: {
    allocations: Array<Omit<SnapshotBudget['allocations'][number], 'amount'> & { amount: Amount }>;
  },
) {
  return budget.allocations.map((allocation) => ({
    snapshot_id: snapshotId,
    wallet_id: allocation.wallet?.id ?? null,
    wallet_name: allocation.wallet?.name ?? ANY_WALLET_LABEL,
    category_id: allocation.category.id,
    category_name: allocation.category.name,
    category_icon: allocation.category.icon ?? null,
    allocated_amount: allocation.amount,
  }));
}

async function writePeriodSnapshot(
  tx: SnapshotTx,
  periodId: number,
  budget: SnapshotBudget,
): Promise<void> {
  const periodExists = await tx.budgetPeriod.findUnique({
    where: { id: periodId },
    select: { id: true },
  });
  if (!periodExists) return;

  const snapshot = await tx.budgetPeriodSnapshot.upsert({
    where: { budget_period_id: periodId },
    update: {
      budget_name: budget.name,
      total_amount: budget.total_amount,
    },
    create: {
      budget_period_id: periodId,
      budget_name: budget.name,
      total_amount: budget.total_amount,
    },
  });
  await tx.budgetPeriodSnapshotAllocation.deleteMany({
    where: { snapshot_id: snapshot.id },
  });
  if (budget.allocations.length > 0) {
    await tx.budgetPeriodSnapshotAllocation.createMany({
      data: snapshotAllocationRows(snapshot.id, budget),
    });
  }
}

async function syncPeriodSnapshot(periodId: number, budgetId: number): Promise<void> {
  if (
    !prisma.budgetPeriodSnapshot ||
    typeof prisma.budgetPeriodSnapshot.upsert !== 'function' ||
    !prisma.budgetPeriodSnapshotAllocation ||
    typeof prisma.budgetPeriodSnapshotAllocation.createMany !== 'function'
  ) {
    return;
  }
  const budget = await loadBudgetForSnapshot(budgetId);
  if (!budget) return;

  try {
    await prisma.$transaction(async (tx) => {
      await writePeriodSnapshot(tx as unknown as SnapshotTx, periodId, budget);
    });
  } catch (error) {
    // Concurrent reconcile may delete the period between create and snapshot.
    if (isPrismaForeignKeyError(error)) return;
    throw error;
  }
}

async function insertPeriods(budgetId: number, windows: DateRange[]): Promise<number> {
  let created = 0;
  const canSnapshot =
    typeof prisma.$transaction === 'function' &&
    prisma.budgetPeriodSnapshot &&
    typeof prisma.budgetPeriodSnapshot.upsert === 'function';
  const budget = canSnapshot ? await loadBudgetForSnapshot(budgetId) : null;

  for (const w of windows) {
    // Match by civil days, not exact timestamps. PG `timestamp` round-trips can
    // turn UTC-noon (canonical) into MX-midnight (06:00Z); exact equality then
    // misses the keeper and reconcile+insert creates perpetual duplicates.
    const startYmd = readWallClockYmd(w.start_date);
    const endYmd = readWallClockYmd(w.end_date);
    const candidates = await prisma.budgetPeriod.findMany({
      where: {
        budget_id: budgetId,
        start_date: { lte: endOfCalendarDay(endYmd) },
        end_date: { gte: startOfCalendarDay(startYmd) },
      },
      select: { id: true, start_date: true, end_date: true },
      orderBy: { id: 'asc' },
    });
    const existing = candidates.find((period) =>
      periodMatchesCalendarWindow(period, w),
    );
    if (existing) continue;

    if (!canSnapshot || !budget) {
      await prisma.budgetPeriod.create({
        data: { budget_id: budgetId, start_date: w.start_date, end_date: w.end_date },
      });
      created++;
      continue;
    }

    try {
      await prisma.$transaction(async (tx) => {
        const period = await tx.budgetPeriod.create({
          data: { budget_id: budgetId, start_date: w.start_date, end_date: w.end_date },
        });
        await writePeriodSnapshot(tx as unknown as SnapshotTx, period.id, budget);
      });
      created++;
    } catch (error) {
      // Another request may have created/deleted the same window mid-flight.
      if (isPrismaForeignKeyError(error)) continue;
      throw error;
    }
  }
  return created;
}

function activeDayBounds(asOf: Date): DateRange {
  const today = todayCalendarDate(asOf);
  return {
    start_date: startOfCalendarDay(today),
    end_date: endOfCalendarDay(today),
  };
}

export async function generatePeriodsOnCreate(
  budgetId: number,
  frequency: BudgetFrequency,
  budgetDateRange: DateRange | null,
  ownerFilter: OwnerFilter,
  options?: { recurrent?: boolean; now?: Date },
): Promise<number> {
  if (!budgetDateRange) return 0;

  let total = await insertPeriods(budgetId, [budgetDateRange]);

  if (frequency === 'CUSTOM' || !options?.recurrent) {
    return total;
  }

  const now = options.now ?? new Date();
  const nextRef = getNextCalendarFortnight(now);
  const nextFortnight = await prisma.fortnight.findFirst({
    where: { ...ownerFilter, ...nextRef },
  });

  if (!nextFortnight || frequency === 'DAILY') {
    return total;
  }

  const windowSource = getCanonicalFortnightBounds(
    nextFortnight.year,
    nextFortnight.month,
    nextFortnight.period,
  );
  const windows = computeBudgetPeriodWindowsForFortnight(frequency, windowSource);
  total += await insertPeriods(budgetId, windows);
  return total;
}

const windowKey = (budgetId: number, range: DateRange) =>
  `${budgetId}:${readWallClockYmd(range.start_date)}:${readWallClockYmd(range.end_date)}`;

type MissingWindow = DateRange & { budget_id: number };

/** When each budget was paused, resumed, or changed how it repeats, from the audit log. */
async function loadScheduleChanges(
  budgetIds: number[],
): Promise<Map<number, BudgetScheduleChange[]>> {
  const rows = await prisma.auditLog.findMany({
    where: {
      entity_type: 'Budget',
      entity_id: { in: budgetIds.map(String) },
      action: 'UPDATE',
      changed_fields: { hasSome: ['active', 'recurrent', 'frequency'] },
    },
    select: { entity_id: true, occurred_at: true, before: true, after: true },
    orderBy: [{ occurred_at: 'asc' }, { id: 'asc' }],
  });
  const out = new Map<number, BudgetScheduleChange[]>();
  for (const row of rows) {
    const before = (row.before ?? {}) as Record<string, unknown>;
    const after = (row.after ?? {}) as Record<string, unknown>;
    const flags = (values: Record<string, unknown>) => ({
      ...(typeof values.active === 'boolean' && { active: values.active }),
      ...(typeof values.recurrent === 'boolean' && { recurrent: values.recurrent }),
    });
    const id = Number(row.entity_id);
    const changes = out.get(id) ?? [];
    changes.push({
      ymd: formatCalendarDate(fromDatabaseTimestamp(row.occurred_at)),
      before: flags(before),
      after: flags(after),
      frequencyChanged: 'frequency' in after,
      // Stored as Mexico City wall clock, so the text starts with the civil day.
      startYmd: typeof after.start_date === 'string' ? after.start_date.slice(0, 10) : null,
    });
    out.set(id, changes);
  }
  return out;
}

/**
 * Inserts the windows with their snapshots in one transaction. It locks the
 * budgets and reads their periods again, so two loads at once cannot create the
 * same day or week twice.
 */
async function insertMissingPeriods(missing: MissingWindow[]): Promise<number> {
  const budgetIds = [...new Set(missing.map((w) => w.budget_id))].sort((a, b) => a - b);
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Budget" WHERE id = ANY(${budgetIds}) ORDER BY id FOR UPDATE`;
    // Read after the lock: a budget paused or edited meanwhile no longer applies.
    const budgets = await tx.budget.findMany({
      where: { id: { in: budgetIds }, active: true, recurrent: true },
      include: {
        allocations: {
          include: {
            wallet: { select: { id: true, name: true } },
            category: { select: { id: true, name: true, icon: true } },
          },
        },
      },
    });
    const budgetById = new Map(budgets.map((budget) => [budget.id, budget]));
    const stored = await tx.budgetPeriod.findMany({
      where: {
        budget_id: { in: budgetIds },
        start_date: { lte: endOfCalendarDay(maxYmd(missing.map((w) => w.end_date))) },
        end_date: { gte: startOfCalendarDay(minYmd(missing.map((w) => w.start_date))) },
      },
      select: { budget_id: true, start_date: true, end_date: true },
    });
    const storedKeys = new Set(stored.map((period) => windowKey(period.budget_id, period)));
    const data = missing.filter(
      (w) => budgetById.has(w.budget_id) && !storedKeys.has(windowKey(w.budget_id, w)),
    );
    if (data.length === 0) return 0;

    const periods = await tx.budgetPeriod.createManyAndReturn({
      data,
      select: { id: true, budget_id: true },
    });
    const snapshots = await tx.budgetPeriodSnapshot.createManyAndReturn({
      data: periods.map((period) => ({
        budget_period_id: period.id,
        budget_name: budgetById.get(period.budget_id)!.name,
        total_amount: budgetById.get(period.budget_id)!.total_amount,
      })),
      select: { id: true, budget_period_id: true },
    });
    const budgetIdByPeriod = new Map(periods.map((period) => [period.id, period.budget_id]));
    await tx.budgetPeriodSnapshotAllocation.createMany({
      data: snapshots.flatMap((snapshot) =>
        snapshotAllocationRows(
          snapshot.id,
          budgetById.get(budgetIdByPeriod.get(snapshot.budget_period_id)!)!,
        ),
      ),
    });
    return periods.length;
  });
}

const minYmd = (dates: Date[]) => dates.map(readWallClockYmd).reduce((a, b) => (a < b ? a : b));
const maxYmd = (dates: Date[]) => dates.map(readWallClockYmd).reduce((a, b) => (a > b ? a : b));

/**
 * Creates the periods each repeating budget is missing in a month, budget by
 * budget: from the period it was created in, and not while it was paused or had
 * another frequency. When nothing is missing it only reads (three queries,
 * whatever the number of budgets).
 */
export async function generatePeriodsForMonth(
  year: number,
  month: number,
  ownerFilter: OwnerFilter,
): Promise<{ total: number }> {
  const budgets = await prisma.budget.findMany({
    where: { ...ownerFilter, active: true, recurrent: true, frequency: { not: 'CUSTOM' } },
    select: { id: true, frequency: true, created_at: true },
  });
  if (budgets.length === 0) return { total: 0 };

  const { first, second } = getCalendarFortnightBoundsForMonth(year, month);
  const [fortnights, periods] = await Promise.all([
    prisma.fortnight.findMany({
      where: { ...ownerFilter, year, month },
      select: { period: true },
    }),
    prisma.budgetPeriod.findMany({
      where: {
        budget_id: { in: budgets.map((budget) => budget.id) },
        start_date: { lte: second.end_date },
        end_date: { gte: first.start_date },
      },
      select: { budget_id: true, start_date: true, end_date: true },
    }),
  ]);

  // A week can fall in both quincenas: the key keeps it once.
  const seen = new Set(periods.map((period) => windowKey(period.budget_id, period)));
  const missingByBudget = new Map<number, DateRange[]>();
  for (const budget of budgets) {
    for (const { period } of fortnights) {
      // Canonical civil bounds, so legacy Fortnight timestamps cannot poison them.
      const windows = computeBudgetPeriodWindowsForFortnight(
        budget.frequency as BudgetFrequency,
        getCanonicalFortnightBounds(year, month, period),
      );
      for (const window of windowsSinceCreation(windows, budget.created_at)) {
        const key = windowKey(budget.id, window);
        if (seen.has(key)) continue;
        seen.add(key);
        missingByBudget.set(budget.id, [...(missingByBudget.get(budget.id) ?? []), window]);
      }
    }
  }
  if (missingByBudget.size === 0) return { total: 0 };

  const changes = await loadScheduleChanges([...missingByBudget.keys()]);
  const missing = budgets.flatMap(({ id }) =>
    windowsWhileRepeating(
      missingByBudget.get(id) ?? [],
      changes.get(id) ?? [],
    ).map((window) => ({ budget_id: id, ...window })),
  );
  if (missing.length === 0) return { total: 0 };
  return { total: await insertMissingPeriods(missing) };
}

/**
 * Leaves out the periods that had closed when the budget changed to its current
 * frequency: they keep the dates and amounts they had. The audit log is only
 * read when some period does not fit the frequency.
 */
async function withoutEarlierFrequencies<Period extends DateRange>(
  budgetId: number,
  frequency: BudgetFrequency,
  periods: Period[],
): Promise<Period[]> {
  if (periods.every((period) => periodFitsFrequency(period, frequency))) return periods;
  const changes = await loadScheduleChanges([budgetId]);
  const change = lastFrequencyChange(changes.get(budgetId) ?? []);
  if (!change) return periods;
  return periods.filter((period) => readWallClockYmd(period.end_date) >= change.ymd);
}

/** The quincena a stored range mostly covers (by its middle day). */
function quincenaOfRange(range: DateRange): DateRange {
  const start = readWallClockYmd(range.start_date);
  const days = Math.round((range.end_date.getTime() - range.start_date.getTime()) / 86_400_000);
  const ref = getCalendarFortnightRefForYmd(addCalendarDays(start, Math.floor(days / 2)));
  return getCanonicalFortnightBounds(ref.year, ref.month, ref.period);
}

/**
 * Aligns Fortnight rows and BIWEEKLY budget periods for a month to canonical
 * calendar bounds so Panel financiero day-proration cannot inflate totals.
 *
 * Prefer update-in-place + dedupe over delete-all/recreate so concurrent monthly
 * panel loads (budget panel + both report summaries) cannot race snapshot FKs.
 */
async function reconcileBiweeklyCalendarAlignment(
  ownerFilter: OwnerFilter,
  year: number,
  month: number,
): Promise<void> {
  const { first, second } = getCalendarFortnightBoundsForMonth(year, month);
  const fortnights = await prisma.fortnight.findMany({
    where: { ...ownerFilter, year, month },
    select: { id: true, period: true, start_date: true, end_date: true },
  });

  for (const fortnight of fortnights) {
    const bounds = getCanonicalFortnightBounds(year, month, fortnight.period);
    if (!periodMatchesCalendarWindow(fortnight, bounds)) {
      await prisma.fortnight.update({
        where: { id: fortnight.id },
        data: {
          start_date: bounds.start_date,
          end_date: bounds.end_date,
        },
      });
    }
  }

  if (fortnights.length === 0) return;

  const expectedWindows = fortnights.map((f) =>
    getCanonicalFortnightBounds(year, month, f.period),
  );

  const budgets = await prisma.budget.findMany({
    where: { ...ownerFilter, active: true, frequency: 'BIWEEKLY' },
    select: { id: true, start_date: true, end_date: true, recurrent: true },
  });
  if (budgets.length === 0) return;

  const monthStart = first.start_date;
  const monthEnd = second.end_date;

  for (const budget of budgets) {
    const stored = await prisma.budgetPeriod.findMany({
      where: {
        budget_id: budget.id,
        start_date: { lte: monthEnd },
        end_date: { gte: monthStart },
      },
      select: { id: true, start_date: true, end_date: true },
      orderBy: { start_date: 'asc' },
    });
    const periods = await withoutEarlierFrequencies(budget.id, 'BIWEEKLY', stored);

    const keepIds = new Set<number>();
    const toDelete: number[] = [];

    for (const window of expectedWindows) {
      const matching = periods
        .filter((period) => periodMatchesCalendarWindow(period, window))
        .sort((a, b) => a.id - b.id);

      if (matching.length === 0) continue;

      // The keeper already covers the window's civil days (see storedRangeMatches).
      const [keeper, ...duplicates] = matching;
      keepIds.add(keeper.id);

      for (const duplicate of duplicates) {
        toDelete.push(duplicate.id);
      }
    }

    for (const period of periods) {
      if (keepIds.has(period.id)) continue;
      if (expectedWindows.some((window) => periodMatchesCalendarWindow(period, window))) {
        continue;
      }
      if (!budget.recurrent) {
        // Nothing would create its only period again: move it instead.
        const quincena = quincenaOfRange(period);
        const taken = periods.some(
          (other) => other.id !== period.id && periodMatchesCalendarWindow(other, quincena),
        );
        if (!taken) {
          if (!periodMatchesCalendarWindow(period, quincena)) {
            await prisma.budgetPeriod.update({ where: { id: period.id }, data: quincena });
          }
          continue;
        }
      }
      toDelete.push(period.id);
    }
    if (toDelete.length > 0) {
      await prisma.budgetPeriod.deleteMany({
        where: { id: { in: toDelete } },
      });
    }

    // Only a repeating budget moves on to the next quincena; its missing
    // periods are created by generatePeriodsForMonth.
    if (!budget.recurrent) continue;

    // Keep template window on the current calendar fortnight when it falls in this month.
    const today = todayCalendarDate();
    const current = getCalendarFortnightRefForYmd(today);
    if (current.year === year && current.month === month) {
      const bounds = getCanonicalFortnightBounds(
        year,
        month,
        current.period,
      );
      if (!storedRangeMatches(budget, bounds)) {
        await prisma.budget.update({
          where: { id: budget.id },
          data: {
            start_date: bounds.start_date,
            end_date: bounds.end_date,
          },
        });
      }
    }
  }
}

/**
 * Rewrites WEEKLY periods onto stable Sun–Sat UTC-noon weeks and drops
 * duplicates so quincena proration cannot pick up an extra day from an
 * 8-day timezone artifact (e.g. $150 + $18.75 = $168.75).
 */
async function reconcileWeeklyCalendarAlignment(
  ownerFilter: OwnerFilter,
  year: number,
  month: number,
): Promise<void> {
  const { first, second } = getCalendarFortnightBoundsForMonth(year, month);
  const monthStart = first.start_date;
  const monthEnd = second.end_date;

  const budgets = await prisma.budget.findMany({
    where: { ...ownerFilter, active: true, frequency: 'WEEKLY' },
    select: { id: true, start_date: true, end_date: true },
  });
  if (budgets.length === 0) return;

  for (const budget of budgets) {
    const stored = await prisma.budgetPeriod.findMany({
      where: {
        budget_id: budget.id,
        start_date: { lte: monthEnd },
        end_date: { gte: monthStart },
      },
      select: { id: true, start_date: true, end_date: true },
      orderBy: { start_date: 'asc' },
    });
    if (stored.length === 0) continue;
    const periods = await withoutEarlierFrequencies(budget.id, 'WEEKLY', stored);

    const seenWeeks = new Set<string>();
    const toDelete: number[] = [];

    for (const period of periods) {
      const canonical = canonicalizeWeeklyPeriod(period);
      const key = `${readWallClockYmd(canonical.start_date)}_${readWallClockYmd(canonical.end_date)}`;
      if (seenWeeks.has(key)) {
        toDelete.push(period.id);
        continue;
      }
      seenWeeks.add(key);

      if (!periodMatchesCalendarWindow(period, canonical)) {
        await prisma.budgetPeriod.update({
          where: { id: period.id },
          data: {
            start_date: canonical.start_date,
            end_date: canonical.end_date,
          },
        });
      }
    }

    if (toDelete.length > 0) {
      await prisma.budgetPeriod.deleteMany({
        where: { id: { in: toDelete } },
      });
    }

    // Align template window to the current calendar week when viewing this month.
    const today = todayCalendarDate();
    const [ty, tm] = today.split('-').map(Number);
    if (ty === year && tm === month) {
      const [week] = calendarWeeksOverlappingRange(today, today);
      if (week && !storedRangeMatches(budget, week)) {
        await prisma.budget.update({
          where: { id: budget.id },
          data: {
            start_date: week.start_date,
            end_date: week.end_date,
          },
        });
      }
    }
  }
}

/**
 * Rewrites DAILY / CUSTOM period endpoints onto UTC-noon civil days so
 * PostgreSQL `timestamp` round-trips cannot shift the calendar day used by
 * Panel financiero proration.
 */
async function reconcileFixedRangeCalendarAlignment(
  ownerFilter: OwnerFilter,
  year: number,
  month: number,
  frequency: 'DAILY' | 'CUSTOM',
): Promise<void> {
  const { first, second } = getCalendarFortnightBoundsForMonth(year, month);
  const monthStart = first.start_date;
  const monthEnd = second.end_date;

  const budgets = await prisma.budget.findMany({
    where: { ...ownerFilter, active: true, frequency },
    select: { id: true },
  });
  if (budgets.length === 0) return;

  const canonicalize =
    frequency === 'DAILY' ? canonicalizeDailyPeriod : canonicalizeCustomPeriod;

  for (const budget of budgets) {
    const stored = await prisma.budgetPeriod.findMany({
      where: {
        budget_id: budget.id,
        start_date: { lte: monthEnd },
        end_date: { gte: monthStart },
      },
      select: { id: true, start_date: true, end_date: true },
    });
    const periods = await withoutEarlierFrequencies(budget.id, frequency, stored);

    for (const period of periods) {
      const canonical = canonicalize(period);
      if (storedRangeMatches(period, canonical)) continue;
      await prisma.budgetPeriod.update({
        where: { id: period.id },
        data: {
          start_date: canonical.start_date,
          end_date: canonical.end_date,
        },
      });
    }
  }
}

/** Aligns the stored periods of a planned month and creates the missing ones. */
export async function ensureBudgetPeriodsForMonth(
  ownerFilter: OwnerFilter,
  year: number,
  month: number,
): Promise<void> {
  const key = `${ownerFilter.user_id ?? 'n'}:${ownerFilter.house_id ?? 'n'}:${year}-${month}`;
  const inflight = ensureBudgetPeriodsInflight.get(key);
  if (inflight) return inflight;

  const run = (async () => {
    const fortnightCount = await prisma.fortnight.count({
      where: { ...ownerFilter, year, month },
    });
    if (fortnightCount === 0) return;

    await reconcileBiweeklyCalendarAlignment(ownerFilter, year, month);
    await reconcileWeeklyCalendarAlignment(ownerFilter, year, month);
    await reconcileFixedRangeCalendarAlignment(ownerFilter, year, month, 'DAILY');
    await reconcileFixedRangeCalendarAlignment(ownerFilter, year, month, 'CUSTOM');

    await generatePeriodsForMonth(year, month, ownerFilter);
  })().finally(() => {
    ensureBudgetPeriodsInflight.delete(key);
  });

  ensureBudgetPeriodsInflight.set(key, run);
  return run;
}

/**
 * Creates the periods a budget still misses, from the month it was created in to
 * the current one. Called before its frequency changes: afterwards nothing would
 * know how the months nobody opened were budgeted.
 */
export async function ensureBudgetPeriodsUntilToday(
  ownerFilter: OwnerFilter,
  createdAt: Date,
): Promise<void> {
  const from = getCalendarFortnightRefForYmd(formatCalendarDate(fromDatabaseTimestamp(createdAt)));
  const to = getCalendarFortnightRefForYmd(todayCalendarDate());
  const planned = await prisma.fortnight.findMany({
    where: {
      ...ownerFilter,
      AND: [
        { OR: [{ year: { gt: from.year } }, { year: from.year, month: { gte: from.month } }] },
        { OR: [{ year: { lt: to.year } }, { year: to.year, month: { lte: to.month } }] },
      ],
    },
    select: { year: true, month: true },
    distinct: ['year', 'month'],
  });
  for (const { year, month } of planned) {
    await ensureBudgetPeriodsForMonth(ownerFilter, year, month);
  }
}

/**
 * Rewrite snapshots for periods that have not ended: the one covering today
 * and any that start later. Closed history (`end_date` before today) stays frozen.
 */
export async function refreshFuturePeriodSnapshots(
  budgetId: number,
  asOf: Date = new Date(),
): Promise<void> {
  if (!prisma.budgetPeriod || typeof prisma.budgetPeriod.findMany !== 'function') return;
  const todayStart = startOfCalendarDay(todayCalendarDate(asOf));
  const periods = await prisma.budgetPeriod.findMany({
    where: {
      budget_id: budgetId,
      end_date: { gte: todayStart },
    },
    select: { id: true },
  });
  await Promise.all(periods.map((period) => syncPeriodSnapshot(period.id, budgetId)));
}

/**
 * After a template schedule/amount change: drop future periods and any period
 * that still covers "today", then regenerate from the new template window.
 *
 * Deleting only `start_date > today` left the old current window in place when
 * CUSTOM (or other) date ranges changed — e.g. 1–30 ago and 1–31 ago both
 * containing today → duplicate cards in Presupuestos and double-count in Panel.
 */
export async function syncBudgetPeriodsAfterTemplateUpdate(
  budgetId: number,
  frequency: BudgetFrequency,
  budgetDateRange: DateRange | null,
  ownerFilter: OwnerFilter,
  options: { recurrent: boolean; now?: Date },
): Promise<void> {
  const asOf = options.now ?? new Date();
  const { start_date: todayStart, end_date: todayEnd } = activeDayBounds(asOf);

  await prisma.budgetPeriod.deleteMany({
    where: {
      budget_id: budgetId,
      OR: [
        { start_date: { gt: todayEnd } },
        {
          start_date: { lte: todayEnd },
          end_date: { gte: todayStart },
        },
      ],
    },
  });

  if (!budgetDateRange?.start_date || !budgetDateRange.end_date) return;

  await generatePeriodsOnCreate(
    budgetId,
    frequency,
    budgetDateRange,
    ownerFilter,
    { recurrent: options.recurrent, now: asOf },
  );
}

/** Drop periods that start after today (used when deactivating a template). */
export async function deleteFuturePeriods(
  budgetId: number,
  asOf: Date = new Date(),
): Promise<number> {
  if (!prisma.budgetPeriod || typeof prisma.budgetPeriod.deleteMany !== 'function') {
    return 0;
  }
  const todayEnd = endOfCalendarDay(todayCalendarDate(asOf));
  const result = await prisma.budgetPeriod.deleteMany({
    where: {
      budget_id: budgetId,
      start_date: { gt: todayEnd },
    },
  });
  return result.count;
}

export async function listActivePeriods(ownerFilter: OwnerFilter, asOf: Date) {
  // The last day of a month already belongs to the 1ª quincena of the next one.
  const { year, month } = getCalendarFortnightRefForYmd(todayCalendarDate(asOf));
  await ensureBudgetPeriodsForMonth(ownerFilter, year, month);

  const { start_date: todayStart, end_date: todayEnd } = activeDayBounds(asOf);

  // Covering-today windows stay visible after a recurrent template is deactivated
  // (current quincena continues; only future periods are cancelled).
  const periods = await prisma.budgetPeriod.findMany({
    where: {
      start_date: { lte: todayEnd },
      end_date: { gte: todayStart },
      OR: [
        { budget: { ...ownerFilter, active: true } },
        { budget: { ...ownerFilter, active: false, recurrent: true } },
      ],
    },
    include: {
      budget: {
        include: {
          allocations: {
            include: {
              wallet: { select: { name: true } },
              category: { select: { name: true, icon: true } },
            },
          },
        },
      },
      snapshot: {
        include: {
          allocations: true,
        },
      },
    },
    orderBy: { start_date: 'asc' },
  });

  const adjustments = await loadAdjustmentsForQuincena(
    ownerFilter,
    getCalendarFortnightRefForYmd(todayCalendarDate(asOf)),
  );
  return Promise.all(
    periods.map((period) =>
      mapBudgetPeriodItem(
        period,
        ownerFilter,
        period.budget.frequency === 'BIWEEKLY'
          ? adjustments.get(period.budget.id) ?? null
          : null,
      ),
    ),
  );
}

/** One-quincena adjustments (MIC-I19) for a quincena, by budget id. */
async function loadAdjustmentsForQuincena(
  ownerFilter: OwnerFilter,
  ref: { year: number; month: number; period: 'FIRST' | 'SECOND' },
): Promise<Map<number, FortnightAdjustmentInput>> {
  const out = new Map<number, FortnightAdjustmentInput>();
  const model = (prisma as { budgetFortnightAdjustment?: { findMany?: unknown } })
    .budgetFortnightAdjustment;
  if (!model || typeof model.findMany !== 'function') return out;
  const rows = await prisma.budgetFortnightAdjustment.findMany({
    where: { ...ownerFilter, ...ref },
    include: { allocations: true },
  });
  for (const row of rows) {
    out.set(row.budget_id, {
      kind: row.kind,
      note: row.note,
      allocations: row.allocations.map((a) => ({
        wallet_id: a.wallet_id,
        category_id: a.category_id,
        amount: Number(a.amount),
      })),
    });
  }
  return out;
}

type BudgetPeriodWithBudget = {
  id: number;
  start_date: Date;
  end_date: Date;
  budget: {
    id: number;
    name: string;
    frequency: BudgetFrequency;
    total_amount: unknown;
    active: boolean;
    recurrent: boolean;
    allocations?: Array<{
      id: number;
      wallet_id: number | null;
      category_id: number;
      amount: unknown;
      wallet: { name: string } | null;
      category: { name: string; icon: string | null };
    }>;
  };
  snapshot: null | {
    id: number;
    budget_name: string;
    total_amount: unknown;
    allocations: Array<{
      id: number;
      wallet_id: number | null;
      wallet_name: string;
      category_id: number;
      category_name: string;
      category_icon: string | null;
      allocated_amount: unknown;
    }>;
  };
};

async function mapBudgetPeriodItem(
  period: BudgetPeriodWithBudget,
  ownerFilter: OwnerFilter,
  adjustment: FortnightAdjustmentInput | null = null,
) {
  const { budget } = period;
  const fallbackAllocations =
    budget.allocations?.map((allocation) => ({
      id: allocation.id,
      wallet_id: allocation.wallet_id,
      wallet_name: allocation.wallet?.name ?? ANY_WALLET_LABEL,
      category_id: allocation.category_id,
      category_name: allocation.category.name,
      category_icon: allocation.category.icon ?? null,
      allocated_amount: allocation.amount,
    })) ?? [];
  const snapshotAllocations = period.snapshot?.allocations ?? fallbackAllocations;
  const allocationInputs = snapshotAllocations.map((allocation) => ({
    wallet_id: allocation.wallet_id,
    category_id: allocation.category_id,
    amount: Number(allocation.allocated_amount),
  }));

  const spend =
    allocationInputs.length > 0
      ? await computePeriodSpendByAllocations(
          prisma,
          allocationInputs,
          {
            start_date: period.start_date,
            end_date: period.end_date,
          },
          ownerFilter,
        )
      : { total_spent: 0, by_allocation: [] };

  const templateAmount = Number(period.snapshot?.total_amount ?? budget.total_amount);
  // A one-quincena adjustment (MIC-I19) replaces the amounts for this period only.
  const effective = applyFortnightAdjustment(
    allocationInputs.map((a) => ({ ...a, budgeted: a.amount })),
    adjustment,
  );
  const allocatedAmount = adjustment
    ? effective.reduce((sum, amount) => sum + amount, 0)
    : templateAmount;
  return {
    period_id: period.id,
    budget_id: budget.id,
    name: period.snapshot?.budget_name ?? budget.name,
    frequency: budget.frequency,
    start_date: period.start_date.toISOString(),
    end_date: period.end_date.toISOString(),
    allocated_amount: allocatedAmount,
    template_amount: templateAmount,
    adjustment: adjustment ? { kind: adjustment.kind, note: adjustment.note ?? null } : null,
    spent_amount: spend.total_spent,
    remaining_amount: adjustment
      ? remainingReserve(
          effective.map((budgeted, index) => ({
            budgeted,
            spent: spend.by_allocation[index]?.spent_amount ?? 0,
          })),
        )
      : allocatedAmount - spend.total_spent,
    active: budget.active,
    recurrent: budget.recurrent,
    allocations: snapshotAllocations.map((a, index) => ({
      id: a.id,
      wallet_id: a.wallet_id,
      wallet_name: a.wallet_name,
      category_id: a.category_id,
      category_name: a.category_name,
      category_icon: a.category_icon ?? null,
      amount: effective[index] ?? Number(a.allocated_amount),
      spent_amount: spend.by_allocation[index]?.spent_amount ?? 0,
    })),
  };
}

export async function listScheduledPeriods(ownerFilter: OwnerFilter, asOf: Date) {
  const todayEnd = endOfCalendarDay(todayCalendarDate(asOf));
  const periods = await prisma.budgetPeriod.findMany({
    where: {
      start_date: { gt: todayEnd },
      budget: { ...ownerFilter, active: true },
    },
    include: {
      budget: {
        include: {
          allocations: {
            include: {
              wallet: { select: { name: true } },
              category: { select: { name: true, icon: true } },
            },
          },
        },
      },
      snapshot: { include: { allocations: true } },
    },
    orderBy: [{ budget_id: 'asc' }, { start_date: 'asc' }],
  });

  const selected: BudgetPeriodWithBudget[] = [];
  const seenRecurrentBudgetIds = new Set<number>();
  for (const period of periods) {
    if (!period.budget.recurrent) {
      selected.push(period);
      continue;
    }
    if (seenRecurrentBudgetIds.has(period.budget.id)) continue;
    seenRecurrentBudgetIds.add(period.budget.id);
    selected.push(period);
  }

  return Promise.all(selected.map((period) => mapBudgetPeriodItem(period, ownerFilter)));
}

export async function listHistoryPeriods(
  ownerFilter: OwnerFilter,
  year: number,
  month: number,
) {
  const monthStr = String(month).padStart(2, '0');
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const monthStart = startOfCalendarDay(`${year}-${monthStr}-01`);
  const monthEnd = endOfCalendarDay(`${year}-${monthStr}-${String(lastDay).padStart(2, '0')}`);
  const now = new Date();

  const periods = await prisma.budgetPeriod.findMany({
    where: {
      end_date: { lt: now, gte: monthStart, lte: monthEnd },
      budget: ownerFilter,
    },
    include: {
      budget: {
        include: {
          allocations: {
            include: {
              wallet: { select: { name: true } },
              category: { select: { name: true, icon: true } },
            },
          },
        },
      },
      snapshot: {
        include: {
          allocations: true,
        },
      },
    },
    orderBy: [{ budget_id: 'asc' }, { start_date: 'asc' }],
  });

  const grouped = new Map<
    number,
    {
      budget_id: number;
      name: string;
      frequency: string;
      allocated_amount: number;
      periods: Array<{
        period_id: number;
        name: string;
        frequency: string;
        start_date: string;
        end_date: string;
        allocated_amount: number;
        spent_amount: number;
        remaining_amount: number;
        allocations: Array<{
          id: number;
          wallet_id: number | null;
          wallet_name: string;
          category_id: number;
          category_name: string;
          category_icon: string | null;
          amount: number;
          spent_amount: number;
        }>;
      }>;
    }
  >();

  for (const period of periods) {
    const { budget } = period;
    if (!grouped.has(budget.id)) {
      grouped.set(budget.id, {
        budget_id: budget.id,
        name: period.snapshot?.budget_name ?? budget.name,
        frequency: budget.frequency,
        allocated_amount: Number(period.snapshot?.total_amount ?? budget.total_amount),
        periods: [],
      });
    }

    const snapshotAllocations =
      period.snapshot?.allocations ??
      budget.allocations.map((allocation) => ({
        id: allocation.id,
        wallet_id: allocation.wallet_id,
        wallet_name: allocation.wallet?.name ?? ANY_WALLET_LABEL,
        category_id: allocation.category_id,
        category_name: allocation.category.name,
        category_icon: allocation.category.icon ?? null,
        allocated_amount: allocation.amount,
      }));
    const allocationInputs = snapshotAllocations.map((a) => ({
      wallet_id: a.wallet_id,
      category_id: a.category_id,
      amount: Number(a.allocated_amount),
    }));

    const spend =
      allocationInputs.length > 0
        ? await computePeriodSpendByAllocations(
            prisma,
            allocationInputs,
            {
              start_date: period.start_date,
              end_date: period.end_date,
            },
            ownerFilter,
          )
        : { total_spent: 0, by_allocation: [] };

    const allocatedAmount = Number(period.snapshot?.total_amount ?? budget.total_amount);
    grouped.get(budget.id)!.periods.push({
      period_id: period.id,
      name: period.snapshot?.budget_name ?? budget.name,
      frequency: budget.frequency,
      start_date: period.start_date.toISOString(),
      end_date: period.end_date.toISOString(),
      allocated_amount: allocatedAmount,
      spent_amount: spend.total_spent,
      remaining_amount: allocatedAmount - spend.total_spent,
      allocations: snapshotAllocations.map((a, index) => ({
        id: a.id,
        wallet_id: a.wallet_id,
        wallet_name: a.wallet_name,
        category_id: a.category_id,
        category_name: a.category_name,
        category_icon: a.category_icon ?? null,
        amount: Number(a.allocated_amount),
        spent_amount: spend.by_allocation[index]?.spent_amount ?? 0,
      })),
    });
  }

  return Array.from(grouped.values());
}

function decimalToNumber(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (
    typeof value === 'object' &&
    value != null &&
    'toNumber' in value &&
    typeof (value as { toNumber: () => number }).toNumber === 'function'
  ) {
    return (value as { toNumber: () => number }).toNumber();
  }
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function mapExpenseRow(expense: {
  id: number;
  description: string;
  amount: unknown;
  payment_date: Date | null;
  created_at: Date;
  is_paid: boolean;
  expense_template_id: number | null;
  credit_installment_current: number | null;
  credit_installment_total: number | null;
  category: { id: number; name: string; icon: string | null } | null;
  wallet: { id: number; name: string; type: string } | null;
}) {
  return {
    id: expense.id,
    description: expense.description,
    amount: decimalToNumber(expense.amount),
    date: formatCalendarDate(expenseEffectiveDate(expense)),
    category: expense.category?.name ?? null,
    categoryIcon: expense.category?.icon ?? null,
    paymentMethod: expense.wallet?.name ?? null,
    walletType: expense.wallet?.type ?? null,
    isPaid: expense.is_paid,
    isRecurring: expense.expense_template_id != null,
    creditInstallmentCurrent: expense.credit_installment_current ?? null,
    creditInstallmentTotal: expense.credit_installment_total ?? null,
    categoryId: expense.category?.id ?? null,
    walletId: expense.wallet?.id ?? null,
  };
}

export type BudgetAllocationExpenseGroup = {
  allocation_id: number;
  expenses: ReturnType<typeof mapExpenseRow>[];
};

export async function listBudgetPeriodExpensesByAllocation(
  periodId: number,
  ownerFilter: OwnerFilter,
): Promise<BudgetAllocationExpenseGroup[]> {
  const period = await prisma.budgetPeriod.findFirst({
    where: {
      id: periodId,
      budget: ownerFilter,
    },
    include: {
      snapshot: {
        include: {
          allocations: true,
        },
      },
      budget: {
        include: {
          allocations: true,
        },
      },
    },
  });

  if (!period) {
    throw new DomainError('P2025', 'Período de presupuesto no encontrado');
  }

  const allocations =
    period.snapshot?.allocations ??
    period.budget.allocations.map((allocation) => ({
      id: allocation.id,
      wallet_id: allocation.wallet_id,
      category_id: allocation.category_id,
    }));
  if (allocations.length === 0) {
    return [];
  }

  const expenses = await prisma.expense.findMany({
    where: {
      ...ownerFilter,
      is_paid: true,
      ...whereExcludeCreditInstallments(),
      payment_date: calendarDayRange(period.start_date, period.end_date),
      OR: allocations.map((allocation) =>
        allocation.wallet_id != null
          ? {
              wallet_id: allocation.wallet_id,
              category_id: allocation.category_id,
            }
          : { category_id: allocation.category_id },
      ),
    },
    include: {
      category: { select: { id: true, name: true, icon: true } },
      wallet: { select: { id: true, name: true, type: true } },
    },
    orderBy: [{ payment_date: 'desc' }, { id: 'desc' }],
  });

  const mapped = expenses.map(mapExpenseRow);

  return allocations.map((allocation) => ({
    allocation_id: allocation.id,
    expenses: mapped.filter(
      (expense) =>
        expense.categoryId === allocation.category_id &&
        (allocation.wallet_id == null ||
          expense.walletId === allocation.wallet_id),
    ),
  }));
}

/** @deprecated Use listBudgetPeriodExpensesByAllocation */
export async function listBudgetPeriodExpenses(
  periodId: number,
  ownerFilter: OwnerFilter,
) {
  const groups = await listBudgetPeriodExpensesByAllocation(periodId, ownerFilter);
  return groups.flatMap((group) => group.expenses);
}

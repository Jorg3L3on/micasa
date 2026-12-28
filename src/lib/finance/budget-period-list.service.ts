import prisma from '@/lib/prisma';
import {
  addCalendarDays,
  endOfCalendarDay,
  startOfCalendarDay,
  todayCalendarDate,
} from '@/lib/calendar-dates';
import {
  compareCalendarFortnight,
  getCalendarFortnightRefForYmd,
  getFortnightYmdBounds,
  type CalendarFortnightRef,
} from '@/lib/fortnight-calendar';
import type { OwnerFilter } from '@/lib/server/get-owner-context';
import {
  ensureBudgetPeriodsForMonth,
  loadCancellations,
  mapBudgetPeriodItem,
  type BudgetPeriodWithBudget,
} from '@/lib/finance/budget-period.service';
import { readWallClockYmd, type BudgetCancellation } from '@/lib/finance/budget-period-windows';
import { allocationKeyOf, type BudgetAdjustmentKind } from '@/lib/finance/budget-fortnight-effective';
import { getMonthPeriodShares } from '@/lib/finance/monthly-budget-panel.service';

/** What `mapPeriodItems` needs of each period. */
export const PERIOD_ITEM_INCLUDE = {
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
} as const;

/** Every quincena with a day between two civil days, both included. */
function quincenasBetween(startYmd: string, endYmd: string): CalendarFortnightRef[] {
  const refs: CalendarFortnightRef[] = [];
  let day = startYmd;
  while (day <= endYmd) {
    const ref = getCalendarFortnightRefForYmd(day);
    refs.push(ref);
    day = addCalendarDays(getFortnightYmdBounds(ref.year, ref.month, ref.period).endYmd, 1);
  }
  return refs;
}

const adjustmentKey = (budgetId: number, { year, month, period }: CalendarFortnightRef) =>
  `${budgetId}:${year}-${month}-${period}`;

/** One-quincena adjustments (MIC-I19) of some budgets, by budget and quincena. */
async function loadAdjustments(ownerFilter: OwnerFilter, budgetIds: number[]) {
  const out = new Map<string, { kind: BudgetAdjustmentKind; note: string | null }>();
  if (budgetIds.length === 0) return out;
  const rows = await prisma.budgetFortnightAdjustment.findMany({
    where: { ...ownerFilter, budget_id: { in: budgetIds } },
    select: { budget_id: true, year: true, month: true, period: true, kind: true, note: true },
  });
  for (const row of rows) {
    out.set(adjustmentKey(row.budget_id, row), { kind: row.kind, note: row.note });
  }
  return out;
}

/**
 * Budget periods as Presupuestos and Claude show them. The amounts of an adjusted
 * quincena, or of a cancelled budget, are the ones Panel counts: a day or a week
 * gets its part of them, and a week in two quincenas a part of each.
 */
export async function mapPeriodItems(
  periods: BudgetPeriodWithBudget[],
  ownerFilter: OwnerFilter,
  asOf: Date,
  cancellations: Map<number, BudgetCancellation> = new Map(),
) {
  const adjustments = await loadAdjustments(ownerFilter, [
    ...new Set(periods.map((period) => period.budget.id)),
  ]);
  const current = getCalendarFortnightRefForYmd(todayCalendarDate(asOf));

  const sharesByMonth = new Map<string, ReturnType<typeof getMonthPeriodShares>>();
  const sharesOf = async (periodId: number, ref: CalendarFortnightRef) => {
    const key = `${ref.year}-${ref.month}`;
    const shares =
      sharesByMonth.get(key) ?? getMonthPeriodShares(ownerFilter, ref.year, ref.month);
    sharesByMonth.set(key, shares);
    return (await shares)[ref.period].get(periodId);
  };

  return Promise.all(
    periods.map(async (period) => {
      const cancellation = cancellations.get(period.id) ?? null;
      const quincenas = quincenasBetween(
        readWallClockYmd(period.start_date),
        cancellation?.ymd ?? readWallClockYmd(period.end_date),
      );
      const adjusted = quincenas.flatMap((ref) => {
        const adjustment = adjustments.get(adjustmentKey(period.budget.id, ref));
        const this_quincena = compareCalendarFortnight(ref, current) === 0;
        return adjustment ? [{ ref, adjustment: { ...adjustment, this_quincena } }] : [];
      });
      if (!cancellation && adjusted.length === 0) return mapBudgetPeriodItem(period, ownerFilter);

      const shares = await Promise.all(
        (cancellation ? quincenas : adjusted.map(({ ref }) => ref)).map((ref) =>
          sharesOf(period.id, ref),
        ),
      );
      return mapBudgetPeriodItem(period, ownerFilter, {
        adjustment:
          (adjusted.find((a) => a.adjustment.this_quincena) ?? adjusted[0])?.adjustment ?? null,
        cancellation,
        effectiveAmounts: (allocations) =>
          allocations.map((allocation) =>
            shares.reduce(
              (amount, quincena) => {
                const share = quincena?.get(allocationKeyOf(allocation));
                if (!share) return amount;
                return amount + share.effective - (cancellation ? 0 : share.template);
              },
              cancellation ? 0 : allocation.amount,
            ),
          ),
      });
    }),
  );
}

/** The periods in progress: "Activos" in Presupuestos and Claude's `list_budgets`. */
export async function listActivePeriods(ownerFilter: OwnerFilter, asOf: Date) {
  const today = todayCalendarDate(asOf);
  // The last day of a month already belongs to the 1ª quincena of the next one.
  const { year, month } = getCalendarFortnightRefForYmd(today);
  await ensureBudgetPeriodsForMonth(ownerFilter, year, month);

  // Covering-today windows stay visible after a recurrent template is deactivated
  // (current quincena continues; only future periods are cancelled).
  const periods = await prisma.budgetPeriod.findMany({
    where: {
      start_date: { lte: endOfCalendarDay(today) },
      end_date: { gte: startOfCalendarDay(today) },
      OR: [
        { budget: { ...ownerFilter, active: true } },
        { budget: { ...ownerFilter, active: false, recurrent: true } },
      ],
    },
    include: PERIOD_ITEM_INCLUDE,
    orderBy: { start_date: 'asc' },
  });
  // A one-time budget that was cancelled and repeats now: that period is over.
  const cancellations = await loadCancellations(periods);
  return mapPeriodItems(
    periods.filter((period) => !cancellations.has(period.id)),
    ownerFilter,
    asOf,
  );
}

/** "Programados": the next period of each repeating budget, and one-time budgets to come. */
export async function listScheduledPeriods(ownerFilter: OwnerFilter, asOf: Date) {
  const periods = await prisma.budgetPeriod.findMany({
    where: {
      start_date: { gt: endOfCalendarDay(todayCalendarDate(asOf)) },
      budget: { ...ownerFilter, active: true },
    },
    include: PERIOD_ITEM_INCLUDE,
    orderBy: [{ budget_id: 'asc' }, { start_date: 'asc' }],
  });

  const seenRecurrentBudgetIds = new Set<number>();
  const selected = periods.filter(({ budget }) => {
    if (!budget.recurrent) return true;
    if (seenRecurrentBudgetIds.has(budget.id)) return false;
    seenRecurrentBudgetIds.add(budget.id);
    return true;
  });
  return mapPeriodItems(selected, ownerFilter, asOf);
}

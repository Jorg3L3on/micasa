import prisma from '@/lib/prisma';
import {
  addCalendarDays,
  endOfCalendarDay,
  startOfCalendarDay,
} from '@/lib/calendar-dates';
import {
  getCalendarFortnightRefForYmd,
  getFortnightYmdBounds,
  type CalendarFortnightRef,
} from '@/lib/fortnight-calendar';
import type { OwnerFilter } from '@/lib/server/get-owner-context';
import { loadCancelDays, mapBudgetPeriodItem } from '@/lib/finance/budget-period.service';
import { readWallClockYmd } from '@/lib/finance/budget-period-windows';
import {
  allocationKeyOf,
  type FortnightAdjustmentInput,
} from '@/lib/finance/budget-fortnight-effective';
import { getMonthPeriodShares } from '@/lib/finance/monthly-budget-panel.service';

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

const quincenaKey = ({ year, month, period }: CalendarFortnightRef) => `${year}-${month}-${period}`;

/** One-quincena adjustments (MIC-I19) of some budgets, by budget and quincena. */
async function loadAdjustments(ownerFilter: OwnerFilter, budgetIds: number[]) {
  const out = new Map<string, FortnightAdjustmentInput>();
  if (budgetIds.length === 0) return out;
  const rows = await prisma.budgetFortnightAdjustment.findMany({
    where: { ...ownerFilter, budget_id: { in: budgetIds } },
    include: { allocations: true },
  });
  for (const row of rows) {
    out.set(`${row.budget_id}:${quincenaKey(row)}`, {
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

/**
 * Budget periods that ended in a month, by budget. A one-time budget cancelled
 * early ended that day. The amounts of an adjusted quincena, or of a cancelled
 * budget, are the ones Panel counts: a day or a week gets its part of them.
 */
export async function listHistoryPeriods(ownerFilter: OwnerFilter, year: number, month: number) {
  const monthStr = String(month).padStart(2, '0');
  const firstYmd = `${year}-${monthStr}-01`;
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const lastYmd = `${year}-${monthStr}-${String(lastDay).padStart(2, '0')}`;
  const monthStart = startOfCalendarDay(firstYmd);
  const monthEnd = endOfCalendarDay(lastYmd);
  const now = new Date();

  const stored = await prisma.budgetPeriod.findMany({
    where: {
      budget: ownerFilter,
      OR: [
        { end_date: { lt: now, gte: monthStart, lte: monthEnd } },
        // Cancelled in this month, whatever its last day was going to be.
        {
          budget: { recurrent: false },
          start_date: { lte: monthEnd },
          end_date: { gte: monthStart },
        },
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
      snapshot: { include: { allocations: true } },
    },
    orderBy: [{ budget_id: 'asc' }, { start_date: 'asc' }],
  });

  const cancelDays = await loadCancelDays(stored);
  const periods = stored.filter((period) => {
    const cancelDay = cancelDays.get(period.id);
    if (cancelDay) {
      return (
        cancelDay >= firstYmd &&
        cancelDay <= lastYmd &&
        readWallClockYmd(period.start_date) <= cancelDay
      );
    }
    return period.end_date < now && period.end_date <= monthEnd;
  });
  const adjustments = await loadAdjustments(ownerFilter, [
    ...new Set(periods.map((period) => period.budget.id)),
  ]);

  const sharesByMonth = new Map<string, ReturnType<typeof getMonthPeriodShares>>();
  const sharesOf = async (periodId: number, ref: CalendarFortnightRef) => {
    const key = `${ref.year}-${ref.month}`;
    const shares =
      sharesByMonth.get(key) ?? getMonthPeriodShares(ownerFilter, ref.year, ref.month);
    sharesByMonth.set(key, shares);
    return (await shares)[ref.period].get(periodId);
  };

  const mapPeriod = async (period: (typeof periods)[number]) => {
    const cancelDay = cancelDays.get(period.id) ?? null;
    const quincenas = quincenasBetween(
      readWallClockYmd(period.start_date),
      cancelDay ?? readWallClockYmd(period.end_date),
    );
    const adjustmentOf = (ref: CalendarFortnightRef) =>
      adjustments.get(`${period.budget.id}:${quincenaKey(ref)}`) ?? null;
    const adjusted = quincenas.filter(adjustmentOf);
    if (!cancelDay && adjusted.length === 0) return mapBudgetPeriodItem(period, ownerFilter);

    const shares = await Promise.all(
      (cancelDay ? quincenas : adjusted).map((ref) => sharesOf(period.id, ref)),
    );
    return mapBudgetPeriodItem(period, ownerFilter, {
      adjustment: adjusted.length > 0 ? adjustmentOf(adjusted[0]) : null,
      cancelledOn: cancelDay,
      effectiveAmounts: (allocations) =>
        allocations.map((allocation) =>
          shares.reduce(
            (amount, quincena) => {
              const share = quincena?.get(allocationKeyOf(allocation));
              if (!share) return amount;
              return amount + share.effective - (cancelDay ? 0 : share.template);
            },
            cancelDay ? 0 : allocation.amount,
          ),
        ),
    });
  };

  const grouped = new Map<
    number,
    {
      budget_id: number;
      name: string;
      frequency: string;
      allocated_amount: number;
      periods: Array<Awaited<ReturnType<typeof mapBudgetPeriodItem>>>;
    }
  >();
  for (const period of periods) {
    const item = await mapPeriod(period);
    const group = grouped.get(item.budget_id) ?? {
      budget_id: item.budget_id,
      name: item.name,
      frequency: item.frequency,
      allocated_amount: item.allocated_amount,
      periods: [],
    };
    group.periods.push(item);
    grouped.set(item.budget_id, group);
  }

  return Array.from(grouped.values());
}

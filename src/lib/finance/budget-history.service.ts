import prisma from '@/lib/prisma';
import { endOfCalendarDay, startOfCalendarDay } from '@/lib/calendar-dates';
import type { OwnerFilter } from '@/lib/server/get-owner-context';
import { loadCancellations } from '@/lib/finance/budget-period.service';
import { mapPeriodItems, PERIOD_ITEM_INCLUDE } from '@/lib/finance/budget-period-list.service';
import { readWallClockYmd } from '@/lib/finance/budget-period-windows';

/**
 * Budget periods that ended in a month, by budget. A one-time budget cancelled
 * early ended that day.
 */
export async function listHistoryPeriods(ownerFilter: OwnerFilter, year: number, month: number) {
  const monthStr = String(month).padStart(2, '0');
  const firstYmd = `${year}-${monthStr}-01`;
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const lastYmd = `${year}-${monthStr}-${String(lastDay).padStart(2, '0')}`;
  const monthEnd = endOfCalendarDay(lastYmd);
  const now = new Date();

  // Also the ones that end later: they may have been cancelled in this month.
  const stored = await prisma.budgetPeriod.findMany({
    where: {
      budget: ownerFilter,
      start_date: { lte: monthEnd },
      end_date: { gte: startOfCalendarDay(firstYmd) },
    },
    include: PERIOD_ITEM_INCLUDE,
    orderBy: [{ budget_id: 'asc' }, { start_date: 'asc' }],
  });

  const cancellations = await loadCancellations(stored);
  const periods = stored.filter((period) => {
    const cancelDay = cancellations.get(period.id)?.ymd;
    if (cancelDay) {
      return (
        cancelDay >= firstYmd &&
        cancelDay <= lastYmd &&
        readWallClockYmd(period.start_date) <= cancelDay
      );
    }
    return period.end_date < now && period.end_date <= monthEnd;
  });

  const items = await mapPeriodItems(periods, ownerFilter, now, cancellations);
  const grouped = new Map<
    number,
    {
      budget_id: number;
      name: string;
      frequency: string;
      allocated_amount: number;
      periods: typeof items;
    }
  >();
  for (const item of items) {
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

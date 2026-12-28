import type { Prisma } from '@/generated/prisma/client';
import type { PrismaClient } from '@/generated/prisma/client';
import {
  addCalendarDays,
  calendarDayRange,
  formatCalendarDate,
  isInDateRange,
  parseCalendarDate,
} from '@/lib/calendar-dates';
import { whereExcludeCreditInstallments } from '@/lib/finance/expense-planning-scope';
import type { OwnerFilter } from '@/lib/server/get-owner-context';

export type DateRange = { start_date: Date; end_date: Date };

export type BudgetAllocationSpendInput = {
  /** Null matches the category on every wallet. */
  wallet_id: number | null;
  category_id: number;
  amount: number;
};

export type AllocationSpendResult = {
  spent_amount: number;
};

export type PeriodSpendResult = {
  total_spent: number;
  by_allocation: AllocationSpendResult[];
};

/** Inclusive civil-day count in Mexico City. */
export function daysInclusiveWallClock(start: Date, end: Date): number {
  const [sy, sm, sd] = formatCalendarDate(start).split('-').map(Number);
  const [ey, em, ed] = formatCalendarDate(end).split('-').map(Number);
  const startDay = Date.UTC(sy, sm - 1, sd);
  const endDay = Date.UTC(ey, em - 1, ed);
  return Math.floor((endDay - startDay) / 86_400_000) + 1;
}

export function getPeriodOverlap(
  period: DateRange,
  scope: DateRange,
): DateRange | null {
  const start =
    period.start_date > scope.start_date ? period.start_date : scope.start_date;
  const end =
    period.end_date < scope.end_date ? period.end_date : scope.end_date;
  if (start > end) return null;
  return { start_date: start, end_date: end };
}

type BudgetPeriodRange = DateRange & { id: number; budget_id: number };

/**
 * The part of each period that counts in a quincena, so no day of a budget
 * counts twice. After a change of frequency the first new period can cover days
 * of older ones that had closed. If those reach the end of the quincena, it had
 * closed too and stays as it was; otherwise the new period counts whole and the
 * older ones up to the day before it.
 */
export function getCountedOverlaps(
  periods: BudgetPeriodRange[],
  scope: DateRange,
): (DateRange | null)[] {
  const scopeEnd = formatCalendarDate(scope.end_date);
  const byBudget = new Map<number, Array<{ id: number; start: string; end: string }>>();
  const rows = periods.map((period) => {
    const overlap = getPeriodOverlap(period, scope);
    if (!overlap) return null;
    const row = {
      id: period.id,
      start: formatCalendarDate(period.start_date),
      end: formatCalendarDate(period.end_date),
    };
    const siblings = byBudget.get(period.budget_id) ?? [];
    siblings.push(row);
    byBudget.set(period.budget_id, siblings);
    return { ...row, overlap, siblings };
  });
  type Row = { id: number; start: string; end: string };
  const replaces = (newer: Row, older: Row) =>
    newer.id > older.id && newer.start <= older.end && newer.end >= older.start;
  const isLeftOut = (row: Row, siblings: Row[]) =>
    siblings.some((other) => replaces(row, other) && other.end >= scopeEnd);

  return rows.map((row) => {
    if (!row || isLeftOut(row, row.siblings)) return null;
    const newerStarts = row.siblings
      .filter((other) => replaces(other, row) && !isLeftOut(other, row.siblings))
      .map((other) => other.start);
    if (newerStarts.length === 0) return row.overlap;
    const lastDay = addCalendarDays(newerStarts.reduce((a, b) => (a < b ? a : b)), -1);
    if (lastDay < formatCalendarDate(row.overlap.start_date)) return null;
    return { start_date: row.overlap.start_date, end_date: parseCalendarDate(lastDay) };
  });
}

export function getOverlapRatio(period: DateRange, overlap: DateRange): number {
  const periodDays = daysInclusiveWallClock(period.start_date, period.end_date);
  const overlapDays = daysInclusiveWallClock(overlap.start_date, overlap.end_date);
  if (periodDays <= 0) return 0;
  return overlapDays / periodDays;
}

export function computeEffectiveAllocated(
  totalAmount: number,
  period: DateRange,
  overlap: DateRange,
): number {
  return totalAmount * getOverlapRatio(period, overlap);
}

type ExpenseClient = Pick<PrismaClient, 'expense'>;
type CategoryClient = Pick<PrismaClient, 'category'>;

/**
 * For each allocation category id, include the id itself plus direct children
 * so parent allocations roll up subcategory spend.
 */
export async function resolveCategoryRollupIds(
  db: CategoryClient,
  categoryIds: number[],
): Promise<Map<number, number[]>> {
  const unique = [...new Set(categoryIds)];
  const map = new Map<number, number[]>();
  for (const id of unique) {
    map.set(id, [id]);
  }
  if (unique.length === 0) return map;

  const children = await db.category.findMany({
    where: { parent_id: { in: unique } },
    select: { id: true, parent_id: true },
  });
  for (const child of children) {
    if (child.parent_id == null) continue;
    const list = map.get(child.parent_id) ?? [child.parent_id];
    list.push(child.id);
    map.set(child.parent_id, list);
  }
  return map;
}

/** Filters for budget spend: paid only, owner-scoped, no TC installment cuotas. */
export function buildBudgetSpendExpenseWhere(
  ownerFilter: OwnerFilter,
  allocation: Pick<BudgetAllocationSpendInput, 'wallet_id' | 'category_id'>,
  window: DateRange,
  rollupCategoryIds?: number[],
): Prisma.ExpenseWhereInput {
  const categoryIds = rollupCategoryIds ?? [allocation.category_id];
  return {
    ...ownerFilter,
    is_paid: true,
    ...(allocation.wallet_id != null ? { wallet_id: allocation.wallet_id } : {}),
    category_id:
      categoryIds.length === 1
        ? categoryIds[0]
        : { in: categoryIds },
    payment_date: calendarDayRange(window.start_date, window.end_date),
    ...whereExcludeCreditInstallments(),
  };
}

/** Sum paid expenses per wallet+category allocation (parent rolls up children). */
export async function computePeriodSpendByAllocations(
  db: ExpenseClient & Partial<CategoryClient>,
  allocations: BudgetAllocationSpendInput[],
  window: DateRange,
  ownerFilter: OwnerFilter,
): Promise<PeriodSpendResult> {
  if (allocations.length === 0) {
    return { total_spent: 0, by_allocation: [] };
  }

  const rollupMap =
    db.category != null
      ? await resolveCategoryRollupIds(
          { category: db.category },
          allocations.map((a) => a.category_id),
        )
      : new Map(
          allocations.map((a) => [a.category_id, [a.category_id]] as const),
        );

  const allCategoryIds = [
    ...new Set(
      allocations.flatMap((a) => rollupMap.get(a.category_id) ?? [a.category_id]),
    ),
  ];

  const walletIds = [
    ...new Set(
      allocations.flatMap((allocation) =>
        allocation.wallet_id == null ? [] : [allocation.wallet_id],
      ),
    ),
  ];
  const matchAnyWallet = allocations.some(
    (allocation) => allocation.wallet_id == null,
  );

  const grouped = await db.expense.groupBy({
    by: ['wallet_id', 'category_id'],
    where: {
      ...ownerFilter,
      is_paid: true,
      ...(matchAnyWallet ? {} : { wallet_id: { in: walletIds } }),
      category_id: { in: allCategoryIds },
      payment_date: calendarDayRange(window.start_date, window.end_date),
      ...whereExcludeCreditInstallments(),
    },
    _sum: { amount: true },
  });

  return spendFromGroupedRows(allocations, rollupMap, grouped);
}

type SpendRow = {
  wallet_id: number | null;
  category_id: number | null;
  _sum: { amount: Prisma.Decimal | number | null };
};

/** Sum grouped expense rows into each allocation (wallet+category, parent rolls up children). */
function spendFromGroupedRows(
  allocations: BudgetAllocationSpendInput[],
  rollupMap: ReadonlyMap<number, readonly number[]>,
  rows: SpendRow[],
): PeriodSpendResult {
  const spentByPair = new Map<string, number>();
  const spentByCategory = new Map<number, number>();
  for (const row of rows) {
    if (row.category_id == null) continue;
    const amount = Number(row._sum.amount ?? 0);
    const pairKey = `${row.wallet_id}|${row.category_id}`;
    spentByPair.set(pairKey, (spentByPair.get(pairKey) ?? 0) + amount);
    spentByCategory.set(
      row.category_id,
      (spentByCategory.get(row.category_id) ?? 0) + amount,
    );
  }

  let total_spent = 0;
  const by_allocation: AllocationSpendResult[] = allocations.map(
    (allocation) => {
      const ids = rollupMap.get(allocation.category_id) ?? [
        allocation.category_id,
      ];
      const spent_amount = ids.reduce((sum, categoryId) => {
        if (allocation.wallet_id == null) {
          return sum + (spentByCategory.get(categoryId) ?? 0);
        }
        return (
          sum + (spentByPair.get(`${allocation.wallet_id}|${categoryId}`) ?? 0)
        );
      }, 0);
      total_spent += spent_amount;
      return { spent_amount };
    },
  );

  return { total_spent, by_allocation };
}

export type PeriodSpendRequest = {
  allocations: BudgetAllocationSpendInput[];
  window: DateRange;
};

/**
 * `computePeriodSpendByAllocations` for several periods with two queries in
 * total: one category rollup and one `groupBy` over the union window (by
 * wallet, category and payment date), split per period in memory. Results come
 * back in request order and match the per-period function.
 */
export async function computePeriodSpendsByAllocations(
  db: ExpenseClient & Partial<CategoryClient>,
  requests: PeriodSpendRequest[],
  ownerFilter: OwnerFilter,
): Promise<PeriodSpendResult[]> {
  const active = requests.filter((request) => request.allocations.length > 0);
  if (active.length === 0) {
    return requests.map(() => ({ total_spent: 0, by_allocation: [] }));
  }

  const allAllocations = active.flatMap((request) => request.allocations);
  const rollupMap =
    db.category != null
      ? await resolveCategoryRollupIds(
          { category: db.category },
          allAllocations.map((a) => a.category_id),
        )
      : new Map(
          allAllocations.map((a) => [a.category_id, [a.category_id]] as const),
        );

  const allCategoryIds = [
    ...new Set(
      allAllocations.flatMap((a) => rollupMap.get(a.category_id) ?? [a.category_id]),
    ),
  ];
  const matchAnyWallet = allAllocations.some((a) => a.wallet_id == null);
  const walletIds = [
    ...new Set(allAllocations.flatMap((a) => (a.wallet_id == null ? [] : [a.wallet_id]))),
  ];
  const start = new Date(Math.min(...active.map((r) => r.window.start_date.getTime())));
  const end = new Date(Math.max(...active.map((r) => r.window.end_date.getTime())));

  const grouped = await db.expense.groupBy({
    by: ['wallet_id', 'category_id', 'payment_date'],
    where: {
      ...ownerFilter,
      is_paid: true,
      ...(matchAnyWallet ? {} : { wallet_id: { in: walletIds } }),
      category_id: { in: allCategoryIds },
      payment_date: calendarDayRange(start, end),
      ...whereExcludeCreditInstallments(),
    },
    _sum: { amount: true },
  });

  return requests.map(({ allocations, window }) => {
    if (allocations.length === 0) return { total_spent: 0, by_allocation: [] };
    const days = calendarDayRange(window.start_date, window.end_date);
    const rows = grouped.filter(
      (row) =>
        row.payment_date != null && isInDateRange(row.payment_date, days),
    );
    return spendFromGroupedRows(allocations, rollupMap, rows);
  });
}

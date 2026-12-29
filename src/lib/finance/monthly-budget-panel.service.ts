import { cache } from 'react';
import { ownerMonthKey, requestMemo } from '@/lib/server/request-memo';
import prisma from '@/lib/prisma';
import type { Prisma } from '@/generated/prisma/client';
import type { OwnerFilter } from '@/lib/server/get-owner-context';
import type {
  MonthlyBudgetAllocationRow,
  MonthlyBudgetPanelResult,
  MonthlyBudgetScope,
} from '@/types/monthly-budget-panel';
import {
  computeEffectiveAllocated,
  computePeriodSpendsByAllocations,
  getCountedOverlaps,
  getPeriodOverlap,
  type DateRange,
  type PeriodSpendRequest,
  type PeriodSpendResult,
} from '@/lib/finance/budget-period-spend';
import {
  getCalendarFortnightBoundsForMonth,
  periodFitsFrequency,
  periodMatchesCalendarWindow,
  type BudgetCancellation,
} from '@/lib/finance/budget-period-windows';
import { ensureBudgetPeriodsForMonth, loadCancellations } from '@/lib/finance/budget-period.service';
import {
  endOfCalendarDay,
  formatCalendarDate,
  todayCalendarDate,
} from '@/lib/calendar-dates';
import { ANY_WALLET_LABEL } from '@/schemas/budget.schema';
import type { CalendarFortnightPeriod } from '@/lib/fortnight-calendar';
import {
  allocationKeyOf,
  applyFortnightAdjustment,
  remainingReserve,
  type FortnightAdjustmentInput,
} from '@/lib/finance/budget-fortnight-effective';

export type { MonthlyBudgetPanelResult } from '@/types/monthly-budget-panel';

type BudgetPanelPeriod = Prisma.BudgetPeriodGetPayload<{
  include: {
    budget: {
      include: {
        allocations: {
          include: {
            category: { select: { id: true; name: true; icon: true } };
            wallet: {
              select: {
                id: true;
                name: true;
                provider_icon_key: true;
                assignee: { select: { id: true; name: true } };
              };
            };
          };
        };
      };
    };
    snapshot: { include: { allocations: true } };
  };
}>;

type PeriodAllocation = Omit<AllocationAgg, 'budgeted' | 'spent'> & { amount: number };
type PeriodAmounts = { total: number; allocations: PeriodAllocation[] };

type AllocationAgg = {
  categoryId: number;
  categoryName: string;
  categoryIcon: string | null;
  walletId: number | null;
  walletName: string;
  walletProviderIconKey: string | null;
  walletAssignee: { id: number; name: string } | null;
  budgeted: number;
  spent: number;
};

const allocationKey = (walletId: number | null, categoryId: number) =>
  allocationKeyOf({ wallet_id: walletId, category_id: categoryId });

/** What one period gives a category in a quincena, before and after its adjustment. */
export type PeriodShare = { template: number; effective: number };
/** By period id, then by `allocationKeyOf`. */
export type PeriodShares = Map<number, Map<string, PeriodShare>>;
type MonthBudgets = {
  panel: MonthlyBudgetPanelResult;
  shares: Record<CalendarFortnightPeriod, PeriodShares>;
};

function walletDisplay(
  walletId: number | null,
  wallet: {
    name: string;
    provider_icon_key: string | null;
    assignee: { id: number; name: string } | null;
  } | null,
): Pick<
  AllocationAgg,
  'walletId' | 'walletName' | 'walletProviderIconKey' | 'walletAssignee'
> {
  return {
    walletId,
    walletName: wallet?.name ?? ANY_WALLET_LABEL,
    walletProviderIconKey: wallet?.provider_icon_key ?? null,
    walletAssignee: wallet?.assignee
      ? { id: wallet.assignee.id, name: wallet.assignee.name }
      : null,
  };
}

/** False for a period from before the budget changed how often it repeats. */
function followsCurrentSchedule({ budget, ...period }: BudgetPanelPeriod): boolean {
  if (budget.frequency !== 'CUSTOM') return periodFitsFrequency(period, budget.frequency);
  const { start_date, end_date } = budget;
  return !start_date || !end_date || periodMatchesCalendarWindow(period, { start_date, end_date });
}

/** True for a period whose last day has passed, cancelled, or from an earlier schedule. */
const usesSavedAmounts = (
  period: BudgetPanelPeriod,
  todayYmd: string,
  cancelled: boolean,
): boolean =>
  cancelled ||
  formatCalendarDate(period.end_date) < todayYmd ||
  !followsCurrentSchedule(period);

type BudgetAllocationRow = BudgetPanelPeriod['budget']['allocations'][number];
type Labels = {
  categories: Map<number, BudgetAllocationRow['category']>;
  wallets: Map<number, NonNullable<BudgetAllocationRow['wallet']>>;
};

/**
 * Names and icons of every category and wallet the periods use. The ones only a
 * closed period still has are read apart; a deleted one is not in the maps.
 */
async function loadLabels(
  periods: BudgetPanelPeriod[],
  ownerFilter: OwnerFilter,
): Promise<Labels> {
  const current = periods.flatMap((period) => period.budget.allocations);
  const saved = periods.flatMap((period) => period.snapshot?.allocations ?? []);
  const categories: Labels['categories'] = new Map(current.map((a) => [a.category_id, a.category]));
  const wallets: Labels['wallets'] = new Map(
    current.flatMap(({ wallet }) => (wallet ? [[wallet.id, wallet] as const] : [])),
  );
  const categoryIds = new Set(saved.map((a) => a.category_id).filter((id) => !categories.has(id)));
  const walletIds = new Set(
    saved.flatMap(({ wallet_id: id }) => (id == null || wallets.has(id) ? [] : [id])),
  );
  const [moreCategories, moreWallets] = await Promise.all([
    categoryIds.size === 0
      ? []
      : prisma.category.findMany({
          where: { ...ownerFilter, id: { in: [...categoryIds] } },
          select: { id: true, name: true, icon: true },
        }),
    walletIds.size === 0
      ? []
      : prisma.wallet.findMany({
          where: { ...ownerFilter, id: { in: [...walletIds] } },
          select: {
            id: true,
            name: true,
            provider_icon_key: true,
            assignee: { select: { id: true, name: true } },
          },
        }),
  ]);
  for (const category of moreCategories) categories.set(category.id, category);
  for (const wallet of moreWallets) wallets.set(wallet.id, wallet);
  return { categories, wallets };
}

/**
 * What a period gives each category: the budget's own amounts, or the ones saved
 * with the period once it closed or when it is from an earlier schedule (700 a
 * quincena is not 700 a week). Names are the current ones; the saved name is for
 * what was deleted since.
 */
function periodAmounts(
  period: BudgetPanelPeriod,
  labels: Labels,
  todayYmd: string,
  cancelled: boolean,
): PeriodAmounts {
  const { budget, snapshot } = period;
  if (!snapshot || !usesSavedAmounts(period, todayYmd, cancelled)) {
    return {
      total: Number(budget.total_amount),
      allocations: budget.allocations.map((allocation) => ({
        categoryId: allocation.category_id,
        categoryName: allocation.category.name,
        categoryIcon: allocation.category.icon ?? null,
        ...walletDisplay(allocation.wallet_id, allocation.wallet),
        amount: Number(allocation.amount),
      })),
    };
  }
  return {
    total: Number(snapshot.total_amount),
    allocations: snapshot.allocations.map((allocation) => {
      const category = labels.categories.get(allocation.category_id);
      const wallet =
        allocation.wallet_id == null ? null : labels.wallets.get(allocation.wallet_id);
      return {
        categoryId: allocation.category_id,
        categoryName: category?.name ?? allocation.category_name,
        categoryIcon: category ? category.icon : allocation.category_icon,
        ...walletDisplay(allocation.wallet_id, wallet ?? null),
        walletName: wallet?.name ?? allocation.wallet_name,
        amount: Number(allocation.allocated_amount),
      };
    }),
  };
}

async function loadMonthBudgets(
  ownerFilter: OwnerFilter,
  year: number,
  month: number,
): Promise<MonthBudgets> {
  await ensureBudgetPeriodsForMonth(ownerFilter, year, month);

  const { first: firstFortnight, second: secondFortnight } =
    getCalendarFortnightBoundsForMonth(year, month);
  const monthStart = firstFortnight.start_date;
  const monthEnd = secondFortnight.end_date;
  const todayYmd = todayCalendarDate();

  // An active budget counts all its periods. A paused one (deleting a budget
  // only pauses it) counts the ones that closed, as Historial shows them, and
  // the one in progress: until it ends if the budget repeats, or until the day
  // it was cancelled if it is a one-time budget.
  const stored = await prisma.budgetPeriod.findMany({
    where: {
      start_date: { lte: monthEnd },
      end_date: { gte: monthStart },
      OR: [
        { budget: { ...ownerFilter, active: true } },
        {
          budget: { ...ownerFilter, active: false },
          start_date: { lte: endOfCalendarDay(todayYmd) },
        },
      ],
    },
    include: {
      budget: {
        include: {
          allocations: {
            include: {
              category: { select: { id: true, name: true, icon: true } },
              wallet: {
                select: {
                  id: true,
                  name: true,
                  provider_icon_key: true,
                  assignee: { select: { id: true, name: true } },
                },
              },
            },
          },
        },
      },
      snapshot: { include: { allocations: true } },
    },
    orderBy: [{ budget_id: 'asc' }, { start_date: 'asc' }],
  });

  const cancellations = await loadCancellations(stored);
  const periods = stored.filter((period) => {
    const cancelDay = cancellations.get(period.id)?.ymd;
    if (cancelDay) return formatCalendarDate(period.start_date) <= cancelDay;
    // Cancelled before the audit log began: the day is unknown until it ends.
    return (
      period.budget.active !== false ||
      period.budget.recurrent ||
      formatCalendarDate(period.end_date) < todayYmd
    );
  });

  if (periods.length === 0) {
    return {
      panel: { first: emptyScope(), second: emptyScope() },
      shares: { FIRST: new Map(), SECOND: new Map() },
    };
  }

  const labels = await loadLabels(periods, ownerFilter);
  const adjustments = await loadMonthAdjustments(ownerFilter, year, month);
  const build = (rows: BudgetPanelPeriod[]) =>
    buildMonthScopes({
      ownerFilter,
      scopes: [firstFortnight, secondFortnight],
      periods: rows,
      cancellations,
      labels,
      adjustments,
      todayYmd,
    });
  const [first, second] = await build(periods);

  // Historial keeps what a cancelled period had by itself, even if the budget
  // came back in the same quincena and its new period took over some days.
  const cancelled = periods.filter((period) => cancellations.get(period.id)?.repeatsSince);
  if (cancelled.length > 0) {
    const [ownFirst, ownSecond] = await build(cancelled);
    for (const [id, share] of ownFirst.shares) first.shares.set(id, share);
    for (const [id, share] of ownSecond.shares) second.shares.set(id, share);
  }

  return {
    panel: { first: first.scope, second: second.scope },
    shares: { FIRST: first.shares, SECOND: second.shares },
  };
}

/**
 * Both quincenas of a month from some periods. Spend for every period
 * overlapping either quincena is read in one batch (two queries), then each
 * scope merges its share in period order.
 */
async function buildMonthScopes({
  ownerFilter,
  scopes,
  periods,
  cancellations,
  labels,
  adjustments,
  todayYmd,
}: {
  ownerFilter: OwnerFilter;
  scopes: [DateRange, DateRange];
  periods: BudgetPanelPeriod[];
  cancellations: Map<number, BudgetCancellation>;
  labels: Labels;
  adjustments: Awaited<ReturnType<typeof loadMonthAdjustments>>;
  todayYmd: string;
}) {
  const amounts = periods.map((period) =>
    periodAmounts(period, labels, todayYmd, cancellations.has(period.id)),
  );
  const ranges = periods.map(({ id, budget_id, start_date, end_date }) => {
    const cancelDay = cancellations.get(id)?.ymd;
    return { id, budget_id, start_date, end_date: cancelDay ? endOfCalendarDay(cancelDay) : end_date };
  });
  // The day each cancelled budget came back as a repeating one, by budget.
  const repeatsSince = new Map(
    periods.flatMap((period) => {
      const day = cancellations.get(period.id)?.repeatsSince;
      return day ? [[period.budget.id, day] as const] : [];
    }),
  );
  const overlapsByScope = scopes.map((scope) => {
    const scopeEnd = formatCalendarDate(scope.end_date);
    return getCountedOverlaps(ranges, scope).map((overlap, index) => {
      // Its first week can start in a quincena that had closed: it stays as it was.
      const period = periods[index];
      const since = repeatsSince.get(period.budget.id);
      if (!since || since <= scopeEnd || cancellations.has(period.id)) return overlap;
      return formatCalendarDate(period.end_date) >= since ? null : overlap;
    });
  });
  const requests: PeriodSpendRequest[] = [];
  const requestIndex = overlapsByScope.map((overlaps) =>
    overlaps.map((overlap, index) => {
      const { allocations } = amounts[index];
      if (!overlap || allocations.length === 0) return null;
      requests.push({
        allocations: allocations.map((a) => ({
          wallet_id: a.walletId,
          category_id: a.categoryId,
          amount: a.amount,
        })),
        window: overlap,
      });
      return requests.length - 1;
    }),
  );
  const results =
    requests.length > 0
      ? await computePeriodSpendsByAllocations(prisma, requests, ownerFilter)
      : [];
  return scopes.map((scope, scopeIndex) =>
    buildBudgetScope(
      scope,
      periods,
      cancellations,
      amounts,
      overlapsByScope[scopeIndex],
      requestIndex[scopeIndex].map((i) => (i == null ? null : results[i])),
      adjustments.get(scopeIndex === 0 ? 'FIRST' : 'SECOND') ?? new Map(),
    ),
  );
}

/**
 * Request-scoped memo of the monthly budget panel. Report summaries and the
 * panel sidebar invoke this several times per render; `cache` dedupes within
 * one RSC render and `requestMemo` within one GET route request.
 */
const getMonthBudgetsCached = cache(
  (
    userId: number | null,
    houseId: number | null,
    year: number,
    month: number,
  ) =>
    requestMemo(ownerMonthKey('monthly-budget-panel', userId, houseId, year, month), () =>
      loadMonthBudgets(
        userId != null
          ? { user_id: userId, house_id: null }
          : { user_id: null, house_id: houseId as number },
        year,
        month,
      ),
    ),
);

const getMonthBudgets = (ownerFilter: OwnerFilter, year: number, month: number) =>
  getMonthBudgetsCached(ownerFilter.user_id, ownerFilter.house_id, year, month);

/** What each budget period gives the two quincenas of a month, as Panel counts it. */
export async function getMonthPeriodShares(
  ownerFilter: OwnerFilter,
  year: number,
  month: number,
): Promise<MonthBudgets['shares']> {
  return (await getMonthBudgets(ownerFilter, year, month)).shares;
}

/**
 * Presupuesto efectivo por quincena para el sidebar del panel financiero.
 * Gasto por periodo de presupuesto que solapa cada quincena seleccionable.
 */
export async function getMonthlyBudgetPanel(
  ownerFilter: OwnerFilter,
  year: number,
  month: number,
): Promise<MonthlyBudgetPanelResult> {
  return (await getMonthBudgets(ownerFilter, year, month)).panel;
}

/**
 * Resto del presupuesto de la quincena (`available` = total − spent).
 * Se suma al compromiso del resumen sin recontar lo ya reflejado en Pagado:
 * p. ej. sobre $3,000 con $1,200 gastados → cuenta $1,800 (total efectivo $3,000).
 */
export async function getFortnightPlanningBudgetRemaining(
  ownerFilter: OwnerFilter,
  year: number,
  month: number,
  period: 'FIRST' | 'SECOND',
): Promise<number> {
  const panel = await getMonthlyBudgetPanel(ownerFilter, year, month);
  return period === 'FIRST' ? panel.first.available : panel.second.available;
}

/** What is left in the month: the remainder of its two quincenas. */
export async function getMonthPlanningBudgetRemaining(
  ownerFilter: OwnerFilter,
  year: number,
  month: number,
): Promise<number> {
  const { first, second } = await getMonthlyBudgetPanel(ownerFilter, year, month);
  return first.available + second.available;
}

function emptyScope(): MonthlyBudgetScope {
  return {
    totalBudget: 0,
    spent: 0,
    available: 0,
    allocations: [],
    sources: [],
    budgets: [],
  };
}

type AdjustmentsByBudget = Map<number, FortnightAdjustmentInput>;

/**
 * One-quincena adjustments for the month, by quincena and budget. Keyed by
 * quincena (not period id), so period rebuilds cannot erase them.
 */
export async function loadMonthAdjustments(
  ownerFilter: OwnerFilter,
  year: number,
  month: number,
): Promise<Map<'FIRST' | 'SECOND', AdjustmentsByBudget>> {
  const out = new Map<'FIRST' | 'SECOND', AdjustmentsByBudget>();
  const model = (prisma as { budgetFortnightAdjustment?: { findMany?: unknown } })
    .budgetFortnightAdjustment;
  if (!model || typeof model.findMany !== 'function') return out;
  const rows = await prisma.budgetFortnightAdjustment.findMany({
    where: { ...ownerFilter, year, month },
    include: { allocations: true },
  });
  for (const row of rows) {
    const byBudget = out.get(row.period) ?? new Map();
    byBudget.set(row.budget_id, {
      kind: row.kind,
      note: row.note,
      allocations: row.allocations.map((a) => ({
        wallet_id: a.wallet_id,
        category_id: a.category_id,
        amount: Number(a.amount),
      })),
    });
    out.set(row.period, byBudget);
  }
  return out;
}

type BudgetAgg = {
  budgetId: number;
  name: string;
  frequency: MonthlyBudgetScope['sources'][number]['frequency'];
  templateTotal: number;
  /** Cancelled in this quincena: it only counts what it had spent. */
  cancelled: boolean;
  rows: Array<
    Omit<AllocationAgg, 'budgeted' | 'spent'> & {
      templateBudgeted: number;
      spent: number;
    }
  >;
};

/** Splits a budget's adjusted amounts among its periods in the quincena, by their share. */
function shareAdjustment(
  agg: BudgetAgg,
  effective: number[],
  periods: BudgetPanelPeriod[],
  shares: PeriodShares,
): void {
  for (const period of periods) {
    if (period.budget.id !== agg.budgetId) continue;
    for (const [i, row] of agg.rows.entries()) {
      const share = shares.get(period.id)?.get(allocationKey(row.walletId, row.categoryId));
      if (!share) continue;
      share.effective =
        row.templateBudgeted > 0 ? (share.template * effective[i]) / row.templateBudgeted : 0;
    }
  }
}

function buildBudgetScope(
  scope: DateRange,
  periods: BudgetPanelPeriod[],
  cancellations: Map<number, BudgetCancellation>,
  amounts: PeriodAmounts[],
  overlaps: (DateRange | null)[],
  spends: (PeriodSpendResult | null)[],
  adjustments: AdjustmentsByBudget = new Map(),
): { scope: MonthlyBudgetScope; shares: PeriodShares } {
  const scopeEnd = formatCalendarDate(scope.end_date);
  const shares: PeriodShares = new Map();
  // 1. Prorate each budget's template into this quincena (periods in order),
  //    and add up its spend per category.
  const byBudget = new Map<number, BudgetAgg>();
  for (const [index, period] of periods.entries()) {
    const overlap = overlaps[index];
    if (!overlap) continue;
    const { budget } = period;
    let agg = byBudget.get(budget.id);
    if (!agg) {
      agg = {
        budgetId: budget.id,
        name: budget.name,
        frequency: cancellations.get(period.id)?.frequency ?? budget.frequency,
        templateTotal: 0,
        cancelled: true,
        rows: [],
      };
      byBudget.set(budget.id, agg);
    }
    // Quincenas that closed before a cancellation keep their whole share. The one
    // it happened in keeps what was spent, up to that share: nothing is reserved.
    const cancelDay = cancellations.get(period.id)?.ymd;
    const cancelledHere = cancelDay != null && cancelDay <= scopeEnd;
    const counted = (cancelledHere && getPeriodOverlap(period, scope)) || overlap;
    if (!cancelledHere) agg.cancelled = false;
    // A cancelled budget that repeats now shows how it was, unless it is back here.
    if (!cancelDay) agg.frequency = budget.frequency;
    const { total, allocations } = amounts[index];
    const periodShares = new Map<string, PeriodShare>();
    shares.set(period.id, periodShares);
    if (!cancelledHere) agg.templateTotal += computeEffectiveAllocated(total, period, counted);
    for (const [allocIndex, { amount, ...allocation }] of allocations.entries()) {
      const key = allocationKey(allocation.walletId, allocation.categoryId);
      let row = agg.rows.find((r) => allocationKey(r.walletId, r.categoryId) === key);
      if (!row) {
        row = { ...allocation, templateBudgeted: 0, spent: 0 };
        agg.rows.push(row);
      }
      const spent = spends[index]?.by_allocation[allocIndex]?.spent_amount ?? 0;
      const share = computeEffectiveAllocated(amount, period, counted);
      const budgeted = cancelledHere ? Math.min(share, spent) : share;
      if (cancelledHere) agg.templateTotal += budgeted;
      row.templateBudgeted += budgeted;
      row.spent += spent;
      periodShares.set(key, { template: budgeted, effective: budgeted });
    }
  }

  // 2. Apply this quincena's adjustment per budget, then merge.
  let totalBudget = 0;
  let totalSpent = 0;
  let available = 0;
  const sourceTotals = new Map<
    MonthlyBudgetScope['sources'][number]['frequency'],
    number
  >();
  const allocationTotals = new Map<
    string,
    AllocationAgg & { templateBudgeted: number }
  >();
  const budgets: MonthlyBudgetScope['budgets'] = [];

  for (const agg of byBudget.values()) {
    const adjustment = adjustments.get(agg.budgetId) ?? null;
    const effective = applyFortnightAdjustment(
      agg.rows.map((row) => ({
        wallet_id: row.walletId,
        category_id: row.categoryId,
        budgeted: row.templateBudgeted,
      })),
      adjustment,
    ).map((amount, i) => (agg.cancelled ? Math.min(amount, agg.rows[i].spent) : amount));
    if (adjustment) shareAdjustment(agg, effective, periods, shares);
    // Cancelled with nothing spent: it leaves no trace in this quincena.
    if (agg.cancelled && agg.rows.every((row) => row.spent === 0)) continue;
    const total = adjustment
      ? effective.reduce((sum, amount) => sum + amount, 0)
      : agg.templateTotal;
    const spent = agg.rows.reduce((sum, row) => sum + row.spent, 0);
    // Spend in a category paused for this quincena is outside the budget: it
    // stays in Pagado but does not count as "usado" of what is left.
    const spentInBudget = adjustment
      ? agg.rows.reduce((sum, row, i) => sum + ((effective[i] ?? 0) > 0 ? row.spent : 0), 0)
      : spent;
    const reserve =
      agg.rows.length > 0
        ? remainingReserve(
            agg.rows.map((row, i) => ({ budgeted: effective[i] ?? 0, spent: row.spent })),
          )
        : Math.max(0, total);

    totalBudget += total;
    totalSpent += spentInBudget;
    available += reserve;
    sourceTotals.set(agg.frequency, (sourceTotals.get(agg.frequency) ?? 0) + total);

    budgets.push({
      budgetId: agg.budgetId,
      name: agg.name,
      frequency: agg.frequency,
      templateTotal: agg.templateTotal,
      total,
      spent,
      remaining: reserve,
      cancelled: agg.cancelled,
      adjustment: adjustment
        ? { kind: adjustment.kind, note: adjustment.note ?? null }
        : null,
      categories: agg.rows.map((row, i) => ({
        categoryId: row.categoryId,
        categoryName: row.categoryName,
        walletId: row.walletId,
        templateBudgeted: row.templateBudgeted,
        budgeted: effective[i] ?? 0,
        spent: row.spent,
      })),
    });

    for (const [i, row] of agg.rows.entries()) {
      const key = allocationKey(row.walletId, row.categoryId);
      const prev = allocationTotals.get(key);
      if (prev) {
        prev.budgeted += effective[i] ?? 0;
        prev.templateBudgeted += row.templateBudgeted;
        prev.spent += row.spent;
        continue;
      }
      allocationTotals.set(key, {
        categoryId: row.categoryId,
        categoryName: row.categoryName,
        categoryIcon: row.categoryIcon,
        walletId: row.walletId,
        walletName: row.walletName,
        walletProviderIconKey: row.walletProviderIconKey,
        walletAssignee: row.walletAssignee,
        budgeted: effective[i] ?? 0,
        templateBudgeted: row.templateBudgeted,
        spent: row.spent,
      });
    }
  }

  const allocations: MonthlyBudgetAllocationRow[] = Array.from(
    allocationTotals.values(),
  )
    .map((row) => {
      const remaining = row.budgeted - row.spent;
      return {
        categoryId: row.categoryId,
        categoryName: row.categoryName,
        categoryIcon: row.categoryIcon,
        walletId: row.walletId,
        walletName: row.walletName,
        walletProviderIconKey: row.walletProviderIconKey,
        walletAssignee: row.walletAssignee,
        budgeted: row.budgeted,
        templateBudgeted: row.templateBudgeted,
        spent: row.spent,
        remaining,
        percentUsed:
          row.budgeted > 0 ? Math.round((row.spent / row.budgeted) * 100) : 0,
      };
    })
    .sort(
      (a, b) =>
        b.templateBudgeted - a.templateBudgeted ||
        a.categoryName.localeCompare(b.categoryName, 'es') ||
        a.walletName.localeCompare(b.walletName, 'es'),
    );

  const result: MonthlyBudgetScope = {
    totalBudget,
    spent: totalSpent,
    available,
    allocations,
    sources: Array.from(sourceTotals.entries())
      .map(([frequency, sourceTotal]) => ({
        frequency,
        totalBudget: sourceTotal,
      }))
      .sort((a, b) => b.totalBudget - a.totalBudget),
    budgets,
  };
  return { scope: result, shares };
}

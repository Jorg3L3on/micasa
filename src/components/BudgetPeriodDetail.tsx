'use client';

import { useEffect, useMemo, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { BudgetUsage } from '@/components/BudgetUsage';
import { CategoryLabel } from '@/components/categories/CategoryLabel';
import { ErrorBanner } from '@/components/error-banner';
import { GlassInset } from '@/components/glass/GlassInset';
import { Button } from '@/components/ui/button';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible';
import { Skeleton } from '@/components/ui/skeleton';
import {
  fetchBudgetPeriodExpenseGroups,
  type BudgetAllocationExpenseGroup,
} from '@/lib/api/budgets';
import { formatDisplayDate } from '@/lib/calendar-dates';
import {
  computeSharedWalletCategoryDisplays,
  formatWalletAdjustmentNote,
  groupAllocationsByWallet,
} from '@/lib/finance/budget-wallet-pool';
import { cn, formatCurrency } from '@/lib/utils';
import type { BudgetAllocationItem } from '@/types/catalog';
import type { ExpenseFeedItem } from '@/types/expenses-feed';
import type { FinanceContextType } from '@/types/finance-context';

const VISIBLE_MOVEMENTS = 5;

type Props = {
  periodId: number;
  allocations: BudgetAllocationItem[];
  context: FinanceContextType;
  /** Previously loaded expense groups for this period (session cache). */
  cachedGroups?: BudgetAllocationExpenseGroup[];
  /** Called when expenses finish loading so the parent can cache them. */
  onGroupsLoaded?: (periodId: number, groups: BudgetAllocationExpenseGroup[]) => void;
};

const AllocationMovements = ({
  expenses,
  categoryName,
}: {
  expenses: ExpenseFeedItem[];
  categoryName: string;
}) => {
  const [open, setOpen] = useState(false);
  const [showAll, setShowAll] = useState(false);

  if (expenses.length === 0) {
    return <p className="text-xs text-muted-foreground">Sin movimientos en este periodo</p>;
  }

  const visible = showAll ? expenses : expenses.slice(0, VISIBLE_MOVEMENTS);

  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <CollapsibleTrigger asChild>
        <button
          type="button"
          className="-my-1 flex min-h-11 w-full items-center justify-between gap-2 rounded-md text-left text-xs font-medium text-primary-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
          aria-label={`${open ? 'Ocultar' : 'Ver'} movimientos de ${categoryName}`}
        >
          {open
            ? 'Ocultar movimientos'
            : `Ver ${expenses.length} ${expenses.length === 1 ? 'movimiento' : 'movimientos'}`}
          <ChevronDown
            className={cn(
              'size-4 shrink-0 transition-transform duration-200 ease-out motion-reduce:transition-none',
              open && 'rotate-180',
            )}
            aria-hidden
          />
        </button>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <ul className="divide-y divide-border/40" aria-label={`Movimientos de ${categoryName}`}>
          {visible.map((expense) => (
            <li key={expense.id} className="flex items-center justify-between gap-3 py-2 text-sm">
              <div className="min-w-0">
                <p className="truncate" title={expense.description}>
                  {expense.description}
                </p>
                <p className="text-xs text-muted-foreground">{formatDisplayDate(expense.date)}</p>
              </div>
              <span className="shrink-0 font-semibold tabular-nums">
                {formatCurrency(expense.amount)}
              </span>
            </li>
          ))}
        </ul>
        {!showAll && expenses.length > VISIBLE_MOVEMENTS ? (
          <Button
            type="button"
            variant="ghost"
            className="h-11 w-full text-primary-text md:h-9"
            onClick={() => setShowAll(true)}
          >
            Ver todos ({expenses.length})
          </Button>
        ) : null}
      </CollapsibleContent>
    </Collapsible>
  );
};

const AllocationRow = ({
  allocation,
  expenses,
  showWallet = false,
  showUsage = true,
  note,
}: {
  allocation: BudgetAllocationItem;
  expenses: ExpenseFeedItem[];
  showWallet?: boolean;
  /** Off when this is the only category: the row above already says it. */
  showUsage?: boolean;
  note?: string | null;
}) => (
  <div className="space-y-2 p-3">
    <div className="min-w-0">
      <CategoryLabel
        name={allocation.category_name}
        icon={allocation.category_icon}
        className="text-sm font-medium"
        iconClassName="size-4"
      />
      {showWallet ? (
        <p className="truncate text-xs text-muted-foreground" title={allocation.wallet_name}>
          {allocation.wallet_name}
        </p>
      ) : null}
    </div>
    {showUsage ? (
      <BudgetUsage
        size="sm"
        spent={allocation.spent_amount ?? 0}
        total={allocation.amount}
        label={`Gasto en ${allocation.category_name}`}
      />
    ) : null}
    {note ? <p className="text-xs text-muted-foreground">{note}</p> : null}
    <AllocationMovements expenses={expenses} categoryName={allocation.category_name} />
  </div>
);

/** Categories of one budget period. The totals are already in the row above it. */
export default function BudgetPeriodDetail({
  periodId,
  allocations,
  context,
  cachedGroups,
  onGroupsLoaded,
}: Props) {
  const [loadedGroups, setLoadedGroups] = useState<BudgetAllocationExpenseGroup[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const groups = cachedGroups ?? loadedGroups;
  const isCached = cachedGroups != null;

  useEffect(() => {
    if (isCached) return;
    let cancelled = false;
    fetchBudgetPeriodExpenseGroups(periodId, context)
      .then((next) => {
        if (cancelled) return;
        setFailed(false);
        setLoadedGroups(next);
        onGroupsLoaded?.(periodId, next);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [isCached, periodId, context, onGroupsLoaded, attempt]);

  const expensesByAllocation = useMemo(
    () => new Map((groups ?? []).map((group) => [group.allocation_id, group.expenses])),
    [groups],
  );
  const walletGroups = useMemo(() => groupAllocationsByWallet(allocations), [allocations]);
  const expensesOf = (id: number) => expensesByAllocation.get(id) ?? [];

  if (allocations.length === 0) {
    return (
      <p className="py-4 text-center text-sm text-muted-foreground">
        Este periodo no tiene categorías asignadas.
      </p>
    );
  }

  if (failed && !groups) {
    return (
      <ErrorBanner>
        <p>No se pudieron cargar los movimientos.</p>
        <Button
          type="button"
          variant="outline"
          className="mt-2 h-11 md:h-9"
          onClick={() => {
            setFailed(false);
            setAttempt((current) => current + 1);
          }}
        >
          Reintentar
        </Button>
      </ErrorBanner>
    );
  }

  if (!groups) {
    return (
      <div className="space-y-3" aria-busy="true" aria-label="Cargando movimientos">
        {walletGroups.map((_, index) => (
          <Skeleton key={index} className="h-28 w-full rounded-xl" />
        ))}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {walletGroups.map((group) => {
        if (group.kind === 'solo') {
          return (
            <GlassInset key={`solo-${group.allocation.id}`} className="p-0">
              <AllocationRow
                allocation={group.allocation}
                expenses={expensesOf(group.allocation.id)}
                showWallet
                showUsage={allocations.length > 1}
              />
            </GlassInset>
          );
        }

        const displays = computeSharedWalletCategoryDisplays(group.pool);
        return (
          <GlassInset
            key={`pool-${group.pool.wallet_id}`}
            className="divide-y divide-border/40 p-0"
          >
            <div className="space-y-2 p-3">
              <p className="truncate text-sm font-semibold" title={group.pool.wallet_name}>
                {group.pool.wallet_name}
              </p>
              <BudgetUsage
                spent={group.pool.spent}
                total={group.pool.allocated}
                label={`Gasto compartido de ${group.pool.wallet_name}`}
              />
            </div>
            {group.items.map(({ allocation }) => {
              const display = displays.get(allocation.id);
              return (
                <AllocationRow
                  key={allocation.id}
                  allocation={allocation}
                  expenses={expensesOf(allocation.id)}
                  note={
                    display && display.walletAdjustment > 0
                      ? formatWalletAdjustmentNote(display)
                      : null
                  }
                />
              );
            })}
          </GlassInset>
        );
      })}
    </div>
  );
}

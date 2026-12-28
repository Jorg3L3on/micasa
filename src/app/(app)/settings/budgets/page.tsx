'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import {
  Ban,
  ChevronDown,
  History,
  MoreHorizontal,
  Pencil,
  PiggyBank,
  Plus,
  Repeat2,
  RotateCcw,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { AuditHistoryOverlay } from '@/components/audit/AuditHistoryOverlay';
import BudgetEditDialog from '@/components/BudgetEditDialog';
import BudgetFormDialog from '@/components/BudgetFormDialog';
import BudgetPeriodDetail from '@/components/BudgetPeriodDetail';
import BudgetReactivateDialog from '@/components/BudgetReactivateDialog';
import { BudgetRowsSkeleton } from '@/components/BudgetSkeletons';
import { BudgetUsage } from '@/components/BudgetUsage';
import ConfirmDeleteDialog from '@/components/ConfirmDeleteDialog';
import { DETAIL_TAB_BAR_PROPS } from '@/components/credit-cards/credit-card-segmented-tabs';
import { FilterChip } from '@/components/filter-chip';
import { GlassCard } from '@/components/glass/GlassCard';
import { InCardTabs } from '@/components/glass/InCardTabs';
import { PageState } from '@/components/glass/PageState';
import { StatusChip } from '@/components/glass/StatusChip';
import { useRegisterMonthlyPanelRefresh } from '@/components/monthly/monthly-panel-refresh';
import { MobilePullToRefresh } from '@/components/motion/mobile-pull-to-refresh';
import { SegmentedControl } from '@/components/segmented-control';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { DetailPeriodNav } from '@/components/wallets/DetailPeriodNav';
import { walletErrorMessage } from '@/components/wallets/wallet-error-copy';
import { useFinanceContext } from '@/context/finance-context';
import {
  ToolbarFiltersPortal,
  useRegisterToolbarActions,
} from '@/context/toolbar-actions-context';
import {
  clearBudgetQuincenaAdjustment,
  createBudget,
  deleteBudget,
  fetchActivePeriods,
  fetchBudgetHistory,
  fetchBudgetTemplates,
  fetchScheduledPeriods,
  setBudgetActive,
  updateBudgetTemplate,
  type BudgetAllocationExpenseGroup,
} from '@/lib/api/budgets';
import { getDataVersion } from '@/lib/api/data-version';
import {
  formatMonthHeading,
  formatMonthInPhrase,
  formatWallClockDateRange,
  todayCalendarDate,
} from '@/lib/calendar-dates';
import { getCurrentCalendarFortnightRef } from '@/lib/fortnight-calendar';
import { PAGE_CREATE_ACTION } from '@/lib/ui/page-create-action';
import { cn, formatCurrency } from '@/lib/utils';
import {
  BUDGET_FREQUENCY_LABELS,
  type BudgetFrequency,
  type Step1Values,
  type Step2Values,
} from '@/schemas/budget.schema';
import type { BudgetListItem, BudgetPeriodItem } from '@/types/catalog';

type BudgetsView = 'budgets' | 'templates';
type BudgetStatus = 'active' | 'history' | 'scheduled';
type BudgetSort = 'attention' | 'name' | 'period_end';

const BUDGET_STATUS_TABS: ReadonlyArray<{ value: BudgetStatus; label: string }> = [
  { value: 'active', label: 'Activos' },
  { value: 'history', label: 'Historial' },
  { value: 'scheduled', label: 'Programados' },
];

const BUDGETS_VIEW_TABS: ReadonlyArray<{ value: BudgetsView; label: string }> = [
  { value: 'budgets', label: 'Presupuestos' },
  { value: 'templates', label: 'Plantillas' },
];

const BUDGET_SORT_OPTIONS: ReadonlyArray<{ value: BudgetSort; label: string }> = [
  { value: 'attention', label: 'Urgencia' },
  { value: 'name', label: 'Nombre' },
  { value: 'period_end', label: 'Cierre de periodo' },
];

const PAGE_SIZE = 10;
const DETAIL_REVEAL_CLASS =
  'animate-in fade-in-0 slide-in-from-top-1 duration-200 ease-out motion-reduce:animate-none';

function useExpenseGroupCache() {
  const cacheRef = useRef(
    new Map<number, { version: string; groups: BudgetAllocationExpenseGroup[] }>(),
  );
  const store = useCallback((periodId: number, groups: BudgetAllocationExpenseGroup[]) => {
    cacheRef.current.set(periodId, { version: getDataVersion(), groups });
  }, []);
  const read = useCallback((periodId: number) => {
    const hit = cacheRef.current.get(periodId);
    return hit?.version === getDataVersion() ? hit.groups : undefined;
  }, []);
  return { store, read };
}

function parseView(value: string | null): BudgetsView {
  return value === 'templates' ? 'templates' : 'budgets';
}

function parseStatus(value: string | null): BudgetStatus {
  return value === 'history' || value === 'scheduled' ? value : 'active';
}

function parseSort(value: string | null): BudgetSort {
  return value === 'name' || value === 'period_end' ? value : 'attention';
}

function isMonthKey(value: string | null): value is string {
  return Boolean(value && /^\d{4}-\d{2}$/.test(value));
}

function parsePage(value: string | null): number {
  const n = Number(value);
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : 1;
}

function setQueryValue(params: URLSearchParams, key: string, value: string | null) {
  if (!value) params.delete(key);
  else params.set(key, value);
}

const frequencyLabel = (frequency: string) =>
  BUDGET_FREQUENCY_LABELS[frequency as BudgetFrequency] ?? frequency;

type BudgetActions = {
  onEdit: (budgetId: number) => void;
  onDeactivate: (budgetId: number) => void;
  onHistory: (budgetId: number, name: string) => void;
  /** Removes this quincena's one-off adjustment (MIC-I19). */
  onRestoreTemplate: (budgetId: number) => void;
};

const BudgetMenu = ({
  budgetId,
  name,
  recurrent,
  active,
  adjusted = false,
  actions,
  className,
}: {
  budgetId: number;
  name: string;
  recurrent: boolean;
  active: boolean;
  adjusted?: boolean;
  actions: BudgetActions;
  className?: string;
}) => (
  <DropdownMenu>
    <DropdownMenuTrigger asChild>
      <Button
        variant="ghost"
        size="icon"
        className={cn('size-11 shrink-0', className)}
        aria-label={`Acciones de ${name}`}
      >
        <MoreHorizontal className="size-4" aria-hidden />
      </Button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end">
      <DropdownMenuItem onClick={() => actions.onEdit(budgetId)}>
        <Pencil className="size-4" aria-hidden />
        Editar presupuesto
      </DropdownMenuItem>
      {adjusted ? (
        <DropdownMenuItem onClick={() => actions.onRestoreTemplate(budgetId)}>
          <RotateCcw className="size-4" aria-hidden />
          Quitar ajuste de esta quincena
        </DropdownMenuItem>
      ) : null}
      <DropdownMenuItem onClick={() => actions.onHistory(budgetId, name)}>
        <History className="size-4" aria-hidden />
        Cambios
      </DropdownMenuItem>
      {active ? (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            className="text-destructive focus:text-destructive"
            onClick={() => actions.onDeactivate(budgetId)}
          >
            <Ban className="size-4" aria-hidden />
            {recurrent ? 'Desactivar' : 'Cancelar presupuesto'}
          </DropdownMenuItem>
        </>
      ) : null}
    </DropdownMenuContent>
  </DropdownMenu>
);

const BudgetRow = ({
  period,
  expanded,
  onToggle,
  actions,
  context,
  expenseCache,
}: {
  period: BudgetPeriodItem;
  expanded: boolean;
  onToggle: () => void;
  actions: BudgetActions;
  context: ReturnType<typeof useFinanceContext>['context'];
  expenseCache: ReturnType<typeof useExpenseGroupCache>;
}) => (
  <article className="relative">
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={expanded}
      className="block w-full px-3 py-3 text-left transition-colors hover:bg-black/[0.02] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/50 sm:px-4 dark:hover:bg-white/[0.03]"
    >
      <span className="flex min-w-0 items-center gap-2 pr-11">
        <span className="truncate text-sm font-semibold" title={period.name}>
          {period.name}
        </span>
        <ChevronDown
          className={cn(
            'size-4 shrink-0 text-muted-foreground transition-transform duration-200 ease-out motion-reduce:transition-none',
            expanded && 'rotate-180',
          )}
          aria-hidden
        />
      </span>
      <span className="mt-0.5 flex flex-wrap items-center gap-x-1.5 pr-11 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1">
          {period.recurrent ? <Repeat2 className="size-3.5" aria-label="Recurrente" /> : null}
          {frequencyLabel(period.frequency)}
        </span>
        <span aria-hidden>·</span>
        <span>{formatWallClockDateRange(period.start_date, period.end_date)}</span>
      </span>
      {period.adjustment ? (
        <span className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <StatusChip tone="info">Ajustado esta quincena</StatusChip>
          {period.template_amount != null
            ? `Normalmente ${formatCurrency(period.template_amount)}`
            : null}
        </span>
      ) : null}
      <BudgetUsage
        className="mt-2.5"
        spent={period.spent_amount}
        total={period.allocated_amount}
        label={`Uso de ${period.name}`}
      />
    </button>
    <BudgetMenu
      budgetId={period.budget_id}
      name={period.name}
      recurrent={period.recurrent}
      active={period.active}
      adjusted={period.adjustment != null}
      actions={actions}
      className="absolute right-1 top-1 sm:right-2"
    />
    {expanded ? (
      <div className={cn('px-3 pb-4 sm:px-4', DETAIL_REVEAL_CLASS)}>
        <BudgetPeriodDetail
          periodId={period.period_id}
          allocations={period.allocations}
          context={context}
          cachedGroups={expenseCache.read(period.period_id)}
          onGroupsLoaded={expenseCache.store}
        />
      </div>
    ) : null}
  </article>
);

export default function BudgetsPage() {
  const { context } = useFinanceContext();
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const expenseCache = useExpenseGroupCache();

  const view = parseView(searchParams.get('view'));
  const status = parseStatus(searchParams.get('status'));
  const q = searchParams.get('q') ?? '';
  const sort = parseSort(searchParams.get('sort'));
  const page = parsePage(searchParams.get('page'));
  const month = isMonthKey(searchParams.get('month')) ? searchParams.get('month')! : todayCalendarDate().slice(0, 7);

  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [periods, setPeriods] = useState<BudgetPeriodItem[]>([]);
  const [templates, setTemplates] = useState<BudgetListItem[]>([]);
  const [expandedPeriodId, setExpandedPeriodId] = useState<number | null>(null);
  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const [editing, setEditing] = useState<BudgetListItem | null>(null);
  const [reactivating, setReactivating] = useState<BudgetListItem | null>(null);
  const [deactivating, setDeactivating] = useState<BudgetListItem | null>(null);
  const [deactivateError, setDeactivateError] = useState<string | null>(null);
  const [budgetHistory, setBudgetHistory] = useState<{ id: number; name: string } | null>(null);
  const loadIdRef = useRef(0);

  const updateQuery = useCallback(
    (mutate: (next: URLSearchParams) => void) => {
      const next = new URLSearchParams(searchParams.toString());
      mutate(next);
      const qs = next.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    },
    [pathname, router, searchParams],
  );

  const setView = useCallback((nextView: BudgetsView) => {
    updateQuery((next) => {
      setQueryValue(next, 'view', nextView === 'budgets' ? null : nextView);
      if (nextView !== 'budgets') {
        next.delete('status');
        next.delete('month');
      }
      next.delete('page');
    });
  }, [updateQuery]);

  const setStatus = useCallback((nextStatus: BudgetStatus) => {
    updateQuery((next) => {
      setQueryValue(next, 'status', nextStatus === 'active' ? null : nextStatus);
      if (nextStatus !== 'history') next.delete('month');
      else if (!next.get('month')) next.set('month', todayCalendarDate().slice(0, 7));
      next.delete('page');
    });
  }, [updateQuery]);

  const [filtersOpen, setFiltersOpen] = useState(false);

  const handleSearchChange = useCallback(
    (value: string) => {
      updateQuery((next) => {
        setQueryValue(next, 'q', value || null);
        next.delete('page');
      });
    },
    [updateQuery],
  );

  const handleSortChange = useCallback(
    (nextSort: BudgetSort) => {
      updateQuery((next) => setQueryValue(next, 'sort', nextSort === 'attention' ? null : nextSort));
    },
    [updateQuery],
  );

  const handleOpenCreate = useCallback(() => setCreateDialogOpen(true), []);

  const primaryActionIcon = useMemo(() => <Plus data-icon="inline-start" />, []);

  const isBudgetsView = view === 'budgets';

  useRegisterToolbarActions({
    search: {
      value: q,
      onChange: handleSearchChange,
      placeholder: 'Buscar presupuesto o categoría',
    },
    filters: isBudgetsView
      ? {
          open: filtersOpen,
          onOpenChange: setFiltersOpen,
          activeCount: sort === 'attention' ? 0 : 1,
        }
      : null,
    primaryAction: {
      label: PAGE_CREATE_ACTION.budget.label,
      onClick: handleOpenCreate,
      icon: primaryActionIcon,
    },
  });

  const loadData = useCallback(async (options?: { silent?: boolean }) => {
    // Wait for finance context sync (default is user/0 before session + URL resolve).
    // Matching loans/wallets: skip the unscoped fetch that races and paints an empty list.
    if (context.type === 'user' && context.id === 0) {
      return;
    }

    const loadId = ++loadIdRef.current;
    const isStale = () => loadId !== loadIdRef.current;
    try {
      if (!options?.silent) setLoading(true);
      const templatesPromise = fetchBudgetTemplates(context);
      if (view === 'templates') {
        const templatesResult = await templatesPromise;
        if (isStale()) return;
        setTemplates(templatesResult);
        setPeriods([]);
        setLoadFailed(false);
        return;
      }
      let periodsResult: BudgetPeriodItem[] = [];
      if (status === 'active') {
        periodsResult = await fetchActivePeriods(context);
      } else if (status === 'scheduled') {
        periodsResult = await fetchScheduledPeriods(context);
      } else {
        const year = Number(month.slice(0, 4));
        const monthNumber = Number(month.slice(5, 7));
        const history = await fetchBudgetHistory(year, monthNumber, context);
        periodsResult = history.flatMap((group) =>
          group.periods.map((period) => ({
            ...period,
            budget_id: group.budget_id,
            active: false,
            recurrent: false,
          })),
        );
      }
      const templatesResult = await templatesPromise;
      if (isStale()) return;
      setTemplates(templatesResult);
      if (status === 'history') {
        // History periods do not say if their budget is recurrent or still active.
        const byId = new Map(templatesResult.map((template) => [template.id, template]));
        periodsResult = periodsResult.map((period) => ({
          ...period,
          active: byId.get(period.budget_id)?.active ?? false,
          recurrent: byId.get(period.budget_id)?.recurrent ?? false,
        }));
      }
      setPeriods(periodsResult);
      setLoadFailed(false);
    } catch (err) {
      if (options?.silent) throw err;
      if (isStale()) return;
      // Never leave the rows of another tab or month under this heading.
      setPeriods([]);
      setTemplates([]);
      setLoadFailed(true);
    } finally {
      if (!isStale()) setLoading(false);
    }
  }, [context, month, status, view]);

  /** After a save the list stays on screen while it updates. */
  const refreshAfterSave = useCallback(async () => {
    try {
      await loadData({ silent: true });
    } catch {
      toast.error('El cambio se guardó, pero la lista no se pudo actualizar. Recarga la página.');
    }
  }, [loadData]);

  const restoreQuincenaTemplate = useCallback(
    async (budgetId: number) => {
      try {
        await clearBudgetQuincenaAdjustment(budgetId, getCurrentCalendarFortnightRef(), context);
        toast.success('Ajuste quitado de esta quincena');
      } catch (err) {
        toast.error(walletErrorMessage(err, 'No se pudo quitar el ajuste. Intenta de nuevo.'));
        return;
      }
      await refreshAfterSave();
    },
    [context, refreshAfterSave],
  );

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handlePullRefresh = useCallback(
    () => loadData({ silent: true }),
    [loadData],
  );
  useRegisterMonthlyPanelRefresh(handlePullRefresh);

  const templateMap = useMemo(
    () => new Map(templates.map((template) => [template.id, template])),
    [templates],
  );

  const periodRows = useMemo(() => {
    const lowered = q.trim().toLowerCase();
    const filtered = periods.filter((period) => {
      if (!lowered) return true;
      return (
        period.name.toLowerCase().includes(lowered) ||
        (templateMap.get(period.budget_id)?.allocations ?? []).some((allocation) =>
          allocation.category_name.toLowerCase().includes(lowered),
        )
      );
    });

    const urgencyScore = (period: BudgetPeriodItem) => {
      if (period.allocated_amount <= 0) return 0;
      const pct = (period.spent_amount / period.allocated_amount) * 100;
      if (pct >= 100) return 3;
      if (pct >= 80) return 2;
      return 1;
    };

    return [...filtered].sort((a, b) => {
      if (sort === 'name') return a.name.localeCompare(b.name, 'es-MX');
      if (sort === 'period_end') return a.end_date.localeCompare(b.end_date);
      const urgencyDelta = urgencyScore(b) - urgencyScore(a);
      if (urgencyDelta !== 0) return urgencyDelta;
      const pctA = a.allocated_amount > 0 ? a.spent_amount / a.allocated_amount : 0;
      const pctB = b.allocated_amount > 0 ? b.spent_amount / b.allocated_amount : 0;
      if (pctB !== pctA) return pctB - pctA;
      return a.name.localeCompare(b.name, 'es-MX');
    });
  }, [periods, q, sort, templateMap]);

  const totalPages = Math.max(1, Math.ceil(periodRows.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedRows = useMemo(
    () => periodRows.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE),
    [periodRows, safePage],
  );

  useEffect(() => {
    if (safePage !== page) {
      updateQuery((next) => setQueryValue(next, 'page', safePage <= 1 ? null : String(safePage)));
    }
  }, [page, safePage, updateQuery]);

  const recurringTemplates = useMemo(() => {
    const lowered = q.trim().toLowerCase();
    return templates.filter(
      (template) =>
        template.recurrent &&
        (!lowered ||
          template.name.toLowerCase().includes(lowered) ||
          template.allocations.some((allocation) =>
            allocation.category_name.toLowerCase().includes(lowered),
          )),
    );
  }, [q, templates]);
  const activeTemplates = recurringTemplates.filter((template) => template.active);
  const inactiveTemplates = recurringTemplates.filter((template) => !template.active);

  const actions: BudgetActions = {
    onEdit: (budgetId) => setEditing(templateMap.get(budgetId) ?? null),
    onDeactivate: (budgetId) => {
      setDeactivateError(null);
      setDeactivating(templateMap.get(budgetId) ?? null);
    },
    onHistory: (id, name) => setBudgetHistory({ id, name }),
    onRestoreTemplate: (budgetId) => void restoreQuincenaTemplate(budgetId),
  };

  const handleCreate = async (basics: Step1Values, allocations: Step2Values['allocations']) => {
    await createBudget(
      {
        ...basics,
        start_date: basics.start_date ?? null,
        end_date: basics.end_date ?? null,
        allocations,
      },
      context,
    );
    toast.success('Presupuesto creado');
    // Show the tab where the new budget is.
    const isScheduled =
      basics.frequency === 'CUSTOM' && (basics.start_date ?? '') > todayCalendarDate();
    const nextStatus: BudgetStatus = isScheduled ? 'scheduled' : 'active';
    if (view !== 'budgets' || status !== nextStatus) {
      updateQuery((next) => {
        for (const key of ['view', 'month', 'page', 'q']) next.delete(key);
        setQueryValue(next, 'status', isScheduled ? nextStatus : null);
      });
      return;
    }
    await refreshAfterSave();
  };

  const handleUpdate = async (basics: Step1Values, allocations: Step2Values['allocations']) => {
    if (!editing) return;
    await updateBudgetTemplate(editing.id, { ...basics, allocations }, context);
    toast.success('Presupuesto actualizado');
    setEditing(null);
    await refreshAfterSave();
  };

  const handleReactivate = async (effectiveDate: string) => {
    if (!reactivating) return;
    await setBudgetActive(reactivating.id, true, effectiveDate, context);
    toast.success('Plantilla reactivada');
    setReactivating(null);
    await refreshAfterSave();
  };

  const handleDeactivate = async () => {
    if (!deactivating) return;
    setDeactivateError(null);
    try {
      await deleteBudget(deactivating.id, context);
    } catch (err) {
      setDeactivateError(
        walletErrorMessage(
          err,
          deactivating.recurrent
            ? 'No se pudo desactivar la plantilla. Intenta de nuevo.'
            : 'No se pudo cancelar el presupuesto. Intenta de nuevo.',
        ),
      );
      return;
    }
    toast.success(deactivating.recurrent ? 'Plantilla desactivada' : 'Presupuesto cancelado');
    setDeactivating(null);
    await refreshAfterSave();
  };

  const currentYear = Number(todayCalendarDate().slice(0, 4));
  const currentMonth = Number(todayCalendarDate().slice(5, 7));
  const selectedYear = Number(month.slice(0, 4));
  const selectedMonth = Number(month.slice(5, 7));
  const isCurrentMonth = selectedYear === currentYear && selectedMonth === currentMonth;

  const moveMonth = useCallback((direction: -1 | 1) => {
    const date = new Date(Date.UTC(selectedYear, selectedMonth - 1 + direction, 1));
    const y = date.getUTCFullYear();
    const m = String(date.getUTCMonth() + 1).padStart(2, '0');
    updateQuery((next) => {
      next.set('month', `${y}-${m}`);
      next.delete('page');
    });
  }, [selectedMonth, selectedYear, updateQuery]);

  const setPage = (nextPage: number) =>
    updateQuery((next) => setQueryValue(next, 'page', nextPage <= 1 ? null : String(nextPage)));

  const loadError = (
    <PageState
      inCard
      kind="error"
      title={isBudgetsView ? 'No se pudieron cargar los presupuestos' : 'No se pudieron cargar las plantillas'}
      description="Revisa tu conexión e intenta de nuevo."
      onRetry={() => void loadData()}
    />
  );

  const noResults = (
    <PageState
      inCard
      kind="empty"
      icon={PiggyBank}
      title={`Nada coincide con “${q}”`}
      action={{ label: 'Limpiar búsqueda', onClick: () => handleSearchChange('') }}
    />
  );

  const createAction = { label: PAGE_CREATE_ACTION.budget.label, onClick: handleOpenCreate };

  const emptyPeriods = () => {
    if (status === 'history') {
      return (
        <PageState
          inCard
          kind="empty"
          icon={PiggyBank}
          title={`Sin presupuestos en ${formatMonthInPhrase(selectedMonth, selectedYear)}`}
          description="Prueba con otro mes."
        />
      );
    }
    if (status === 'scheduled') {
      return (
        <PageState
          inCard
          kind="empty"
          icon={PiggyBank}
          title="No hay presupuestos programados"
          description="Aquí aparecen los que empiezan más adelante."
        />
      );
    }
    return (
      <PageState
        inCard
        kind="empty"
        icon={PiggyBank}
        title={templates.length === 0 ? 'Aún no tienes presupuestos' : 'No hay presupuestos activos'}
        description="Pon un límite a una categoría y mira cuánto te queda."
        action={createAction}
      />
    );
  };

  const renderPeriods = () => {
    if (loading) return <BudgetRowsSkeleton />;
    if (loadFailed) return loadError;
    if (pagedRows.length === 0) return q ? noResults : emptyPeriods();
    return (
      <>
        <div className="divide-y divide-border/40">
          {pagedRows.map((period) => (
            <BudgetRow
              key={period.period_id}
              period={period}
              expanded={expandedPeriodId === period.period_id}
              onToggle={() =>
                setExpandedPeriodId((current) =>
                  current === period.period_id ? null : period.period_id,
                )
              }
              actions={actions}
              context={context}
              expenseCache={expenseCache}
            />
          ))}
        </div>
        {totalPages > 1 ? (
          <div className="flex items-center justify-between gap-2 border-t border-border/40 p-3 text-sm text-muted-foreground sm:px-4">
            <p>
              Página {safePage} de {totalPages}
            </p>
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                className="h-11 md:h-9"
                disabled={safePage <= 1}
                onClick={() => setPage(safePage - 1)}
              >
                Anterior
              </Button>
              <Button
                variant="outline"
                className="h-11 md:h-9"
                disabled={safePage >= totalPages}
                onClick={() => setPage(safePage + 1)}
              >
                Siguiente
              </Button>
            </div>
          </div>
        ) : null}
      </>
    );
  };

  const renderTemplateRow = (template: BudgetListItem) => (
    <div
      key={template.id}
      className="flex min-h-14 items-center gap-2 py-1.5 pl-3 pr-1 sm:pl-4 sm:pr-2"
    >
      <div className={cn('min-w-0 flex-1', !template.active && 'text-muted-foreground')}>
        <p className="truncate text-sm font-semibold" title={template.name}>
          {template.name}
        </p>
        <p className="text-xs text-muted-foreground">
          {frequencyLabel(template.frequency)} ·{' '}
          <span className="tabular-nums">{formatCurrency(template.allocated_amount)}</span>
        </p>
      </div>
      {template.active ? (
        <BudgetMenu
          budgetId={template.id}
          name={template.name}
          recurrent
          active
          actions={actions}
        />
      ) : (
        <Button
          variant="ghost"
          className="h-11 shrink-0 text-primary-text"
          onClick={() => setReactivating(template)}
          aria-label={`Reactivar ${template.name}`}
        >
          <RotateCcw className="size-4" aria-hidden />
          Reactivar
        </Button>
      )}
    </div>
  );

  const renderTemplates = () => {
    if (loading) {
      return (
        <GlassCard flush>
          <BudgetRowsSkeleton />
        </GlassCard>
      );
    }
    if (loadFailed) return <GlassCard>{loadError}</GlassCard>;
    if (recurringTemplates.length === 0) {
      return (
        <GlassCard>
          {q ? (
            noResults
          ) : (
            <PageState
              inCard
              kind="empty"
              icon={Repeat2}
              title="Aún no tienes plantillas"
              description="Un presupuesto recurrente se repite solo cada periodo y se administra aquí."
              action={createAction}
            />
          )}
        </GlassCard>
      );
    }
    return [
      { title: 'Plantillas activas', rows: activeTemplates },
      { title: 'Plantillas inactivas', rows: inactiveTemplates },
    ]
      .filter((section) => section.rows.length > 0)
      .map((section) => (
        <GlassCard
          key={section.title}
          flush
          title={section.title}
          actions={
            <span className="text-xs tabular-nums text-muted-foreground">
              {section.rows.length}
            </span>
          }
        >
          <div className="divide-y divide-border/40 border-t border-border/40">
            {section.rows.map(renderTemplateRow)}
          </div>
        </GlassCard>
      ));
  };

  return (
    <MobilePullToRefresh onRefresh={handlePullRefresh} ariaLabel="Presupuestos">
      <div className="space-y-5">
        {isBudgetsView ? (
          <ToolbarFiltersPortal>
            <div>
              <p className="mb-1.5 eyebrow text-muted-foreground">Orden</p>
              <div className="flex flex-wrap gap-2" role="group" aria-label="Ordenar presupuestos">
                {BUDGET_SORT_OPTIONS.map((option) => (
                  <FilterChip
                    key={option.value}
                    selected={sort === option.value}
                    onClick={() => handleSortChange(option.value)}
                  >
                    {option.label}
                  </FilterChip>
                ))}
              </div>
            </div>
          </ToolbarFiltersPortal>
        ) : null}

        <SegmentedControl
          {...DETAIL_TAB_BAR_PROPS}
          embedded={false}
          value={view}
          onValueChange={(value) => setView(parseView(value))}
          ariaLabel="Vista de presupuestos"
          options={BUDGETS_VIEW_TABS.map((tab) => ({ ...tab }))}
        />

        {q ? (
          <Button
            type="button"
            variant="outline"
            className="h-11 max-w-full rounded-full md:hidden"
            onClick={() => handleSearchChange('')}
            aria-label={`Quitar búsqueda ${q}`}
          >
            <span className="truncate">Búsqueda: {q}</span>
            <X className="size-4 shrink-0" aria-hidden />
          </Button>
        ) : null}

        {isBudgetsView ? (
          <GlassCard flush aria-label="Presupuestos">
            <div className="space-y-3 border-b border-border/40 p-3 sm:p-4">
              <InCardTabs
                label="Estado de presupuestos"
                showLabel={false}
                value={status}
                options={BUDGET_STATUS_TABS}
                onChange={setStatus}
              />
              {status === 'history' ? (
                <DetailPeriodNav
                  eyebrow="Mes actual"
                  label={formatMonthHeading(selectedMonth, selectedYear)}
                  previousLabel="Mes anterior"
                  nextLabel="Mes siguiente"
                  resetLabel="Volver al mes actual"
                  canGoNext={!isCurrentMonth}
                  showReset={!isCurrentMonth}
                  onPrevious={() => moveMonth(-1)}
                  onNext={() => moveMonth(1)}
                  onReset={() =>
                    updateQuery((next) => {
                      next.set('month', todayCalendarDate().slice(0, 7));
                      next.delete('page');
                    })
                  }
                />
              ) : null}
            </div>
            {renderPeriods()}
          </GlassCard>
        ) : (
          renderTemplates()
        )}

        {budgetHistory ? (
          <AuditHistoryOverlay
            open
            onOpenChange={(open) => {
              if (!open) setBudgetHistory(null);
            }}
            entityType="Budget"
            entityId={budgetHistory.id}
            title={`Cambios de ${budgetHistory.name}`}
          />
        ) : null}

        <BudgetFormDialog
          open={createDialogOpen}
          onOpenChange={setCreateDialogOpen}
          onCreate={handleCreate}
        />

        {editing ? (
          <BudgetEditDialog
            key={editing.id}
            budget={editing}
            onClose={() => setEditing(null)}
            onSave={handleUpdate}
          />
        ) : null}

        {reactivating ? (
          <BudgetReactivateDialog
            key={reactivating.id}
            name={reactivating.name}
            onClose={() => setReactivating(null)}
            onReactivate={handleReactivate}
          />
        ) : null}

        {deactivating ? (
          <ConfirmDeleteDialog
            open
            onOpenChange={(open) => {
              if (!open) setDeactivating(null);
            }}
            onConfirm={handleDeactivate}
            title={deactivating.recurrent ? 'Desactivar plantilla' : 'Cancelar presupuesto'}
            description={
              deactivating.recurrent
                ? 'El periodo actual sigue en Activos y ya no se crean más. Puedes reactivarla desde Plantillas.'
                : 'El periodo actual sigue hasta que termine y los siguientes se cancelan. No se puede volver a activar.'
            }
            itemName={deactivating.name}
            error={deactivateError}
            confirmLabel={deactivating.recurrent ? 'Desactivar' : 'Cancelar presupuesto'}
            loadingLabel={deactivating.recurrent ? 'Desactivando…' : 'Cancelando…'}
          />
        ) : null}
      </div>
    </MobilePullToRefresh>
  );
}

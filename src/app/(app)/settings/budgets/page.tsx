'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { getDataVersion } from '@/lib/api/data-version';
import { useRegisterMonthlyPanelRefresh } from '@/components/monthly/monthly-panel-refresh';
import { toast } from 'sonner';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import EmptyState from '@/components/EmptyState';
import { FilterChip } from '@/components/filter-chip';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { SegmentedControl } from '@/components/segmented-control';
import { useFinanceContext } from '@/context/finance-context';
import { PAGE_CREATE_ACTION } from '@/lib/ui/page-create-action';
import {
  ToolbarFiltersPortal,
  useRegisterToolbarActions,
} from '@/context/toolbar-actions-context';
import BudgetPeriodDetail from '@/components/BudgetPeriodDetail';
import BudgetFormDialog from '@/components/BudgetFormDialog';
import BudgetTemplateFieldsDialog from '@/components/BudgetTemplateFieldsDialog';
import BudgetAllocationsDialog from '@/components/BudgetAllocationsDialog';
import ConfirmDeleteDialog from '@/components/ConfirmDeleteDialog';
import { MobilePullToRefresh } from '@/components/motion/mobile-pull-to-refresh';
import {
  createBudget,
  deleteBudget,
  fetchActivePeriods,
  fetchBudgetHistory,
  fetchBudgetTemplates,
  fetchScheduledPeriods,
  setBudgetActive,
  updateBudgetAllocations,
  updateBudgetTemplate,
  clearBudgetQuincenaAdjustment,
  type BudgetAllocationExpenseGroup,
} from '@/lib/api/budgets';
import { getCurrentCalendarFortnightRef } from '@/lib/fortnight-calendar';
import {
  formatMonthHeading,
  formatWallClockDateRange,
  todayCalendarDate,
} from '@/lib/calendar-dates';
import { STATUS_BADGE_CLASS, STATUS_FILL_CLASS, STATUS_SOFT_CLASS, STATUS_TEXT_CLASS } from '@/lib/status-tone';
import { formatCurrency, cn } from '@/lib/utils';
import type { BudgetListItem, BudgetPeriodItem } from '@/types/catalog';
import type { Step1Values, Step2Values } from '@/schemas/budget.schema';
import { BUDGET_FREQUENCY_LABELS, type BudgetFrequency } from '@/schemas/budget.schema';
import {
  AlertCircle,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  MoreHorizontal,
  PiggyBank,
  Plus,
  Repeat2,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { AuditHistoryOverlay } from '@/components/audit/AuditHistoryOverlay';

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

const MOTION_TABS_INDICATOR_CLASS =
  'shadow-glow ring-1 ring-primary/35';

const BUDGET_SORT_OPTIONS: ReadonlyArray<{ value: BudgetSort; label: string }> = [
  { value: 'attention', label: 'Urgencia' },
  { value: 'name', label: 'Nombre' },
  { value: 'period_end', label: 'Cierre de periodo' },
];

const SEGMENT_SWIPE_PX = 48;
const SEGMENT_FLICK_VX = 480;

function clampSegment(value: number, max: number) {
  return Math.min(max, Math.max(0, value));
}

function useBudgetStatusSwipe(status: BudgetStatus, setStatus: (status: BudgetStatus) => void) {
  const count = BUDGET_STATUS_TABS.length;
  const statusIndex = Math.max(
    0,
    BUDGET_STATUS_TABS.findIndex((tab) => tab.value === status),
  );
  const panelStartRef = useRef<{ x: number; y: number; t: number } | null>(null);
  const suppressPanelClickRef = useRef(false);

  const commitIndex = useCallback(
    (nextIndex: number) => {
      const next = BUDGET_STATUS_TABS[clampSegment(nextIndex, count - 1)];
      if (next && next.value !== status) setStatus(next.value);
    },
    [count, setStatus, status],
  );

  const onPanelPointerDown = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    if (event.target instanceof Element && event.target.closest('[data-no-swipe]')) {
      panelStartRef.current = null;
      return;
    }
    panelStartRef.current = { x: event.clientX, y: event.clientY, t: event.timeStamp };
  }, []);

  const onPanelPointerUp = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      const start = panelStartRef.current;
      panelStartRef.current = null;
      if (!start) return;
      const dx = event.clientX - start.x;
      const dy = event.clientY - start.y;
      if (Math.abs(dx) < Math.abs(dy)) return;
      const dt = Math.max(event.timeStamp - start.t, 1);
      const vx = (dx / dt) * 1000;
      const flicked = Math.abs(vx) >= SEGMENT_FLICK_VX;
      const swiped = Math.abs(dx) >= SEGMENT_SWIPE_PX;
      if (!flicked && !swiped) return;
      suppressPanelClickRef.current = true;
      if (dx < 0 || vx < -SEGMENT_FLICK_VX) commitIndex(statusIndex + 1);
      else commitIndex(statusIndex - 1);
    },
    [commitIndex, statusIndex],
  );

  const onPanelClickCapture = useCallback((event: ReactMouseEvent<HTMLDivElement>) => {
    if (!suppressPanelClickRef.current) return;
    suppressPanelClickRef.current = false;
    event.preventDefault();
    event.stopPropagation();
  }, []);

  return {
    onPanelPointerDown,
    onPanelPointerUp,
    onPanelClickCapture,
  };
}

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

function ProgressBar({ spent, total }: { spent: number; total: number }) {
  const percent = total > 0 ? Math.round((spent / total) * 100) : 0;
  const clamped = Math.min(Math.max(percent, 0), 100);
  const toneClass =
    percent >= 100
      ? STATUS_FILL_CLASS.overdue
      : percent >= 80
        ? STATUS_FILL_CLASS.pending
        : STATUS_FILL_CLASS.expense;
  return (
    <div className="space-y-1.5">
      <div className="h-2 w-full overflow-hidden rounded-full bg-muted/60">
        <div
          className={cn(
            'h-full rounded-full transition-[width] duration-300 ease-out motion-reduce:transition-none',
            toneClass,
          )}
          style={{ width: `${clamped}%` }}
        />
      </div>
      <p className="text-right text-caption text-muted-foreground">{percent}% usado</p>
    </div>
  );
}

function BudgetsEmpty({ title, description }: { title: string; description: string }) {
  return <EmptyState icon={PiggyBank} message={title} description={description} />;
}

function BudgetRow({
  period,
  expanded,
  onToggle,
  onOpenEdit,
  onOpenAllocations,
  onOpenDeactivate,
  onOpenHistory,
  onRestoreTemplate,
  context,
  expenseCache,
}: {
  period: BudgetPeriodItem;
  expanded: boolean;
  onToggle: () => void;
  onOpenEdit: (budgetId: number) => void;
  onOpenAllocations: (budgetId: number) => void;
  onOpenDeactivate: (budgetId: number) => void;
  onOpenHistory: (budgetId: number, name: string) => void;
  /** Removes this quincena's one-off adjustment (MIC-I19). */
  onRestoreTemplate: (budgetId: number) => void;
  context: ReturnType<typeof useFinanceContext>['context'];
  expenseCache: ReturnType<typeof useExpenseGroupCache>;
}) {
  const percent = period.allocated_amount > 0 ? (period.spent_amount / period.allocated_amount) * 100 : 0;
  const warning = percent >= 80 && percent < 100;
  const over = percent >= 100;
  const remaining = period.allocated_amount - period.spent_amount;
  const remainingTone =
    remaining < 0
      ? STATUS_TEXT_CLASS.overdue
      : warning
        ? STATUS_TEXT_CLASS.pending
        : STATUS_TEXT_CLASS.success;

  return (
    <article className="border-b border-border/60 last:border-b-0">
      <div className="px-4 py-3 sm:px-5">
        <div className="flex items-start gap-3">
          <button
            type="button"
            onClick={onToggle}
            className="flex min-w-0 flex-1 flex-col gap-2 text-left"
            aria-expanded={expanded}
          >
            <div className="flex items-center gap-2">
              <span className={cn('flex h-5 w-5 shrink-0 items-center justify-center rounded-full', STATUS_SOFT_CLASS.expense)}>
                <PiggyBank className="h-3 w-3" aria-hidden />
              </span>
              <span className="truncate text-sm font-semibold">{period.name}</span>
              {period.adjustment ? (
                <Badge
                  variant="outline"
                  className={cn(
                    'h-5 shrink-0 rounded-full border-transparent px-2 text-caption font-semibold',
                    STATUS_SOFT_CLASS.info,
                  )}
                >
                  Ajustado esta quincena
                </Badge>
              ) : null}
              {period.recurrent ? (
                <Repeat2 className={cn('h-3.5 w-3.5 shrink-0', STATUS_TEXT_CLASS.expense)} aria-hidden />
              ) : null}
            </div>
            <div className="flex items-center justify-between gap-3 text-xs">
              <p className="truncate text-muted-foreground">
                {formatWallClockDateRange(period.start_date, period.end_date)}
              </p>
              <p className="shrink-0 font-sans tabular-nums text-muted-foreground">
                {formatCurrency(period.spent_amount)} / {formatCurrency(period.allocated_amount)}
                {period.adjustment && period.template_amount != null ? (
                  <span className="ml-1 text-caption">
                    · plantilla {formatCurrency(period.template_amount)}
                  </span>
                ) : null}
              </p>
            </div>
            <ProgressBar spent={period.spent_amount} total={period.allocated_amount} />
          </button>
          <div className="flex shrink-0 items-start gap-2">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-9"
                  aria-label={`Acciones de ${period.name}`}
                >
                  <MoreHorizontal className="h-4 w-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onClick={() => onOpenEdit(period.budget_id)}>
                  Editar definición
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => onOpenAllocations(period.budget_id)}>
                  Editar asignaciones
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => onOpenHistory(period.budget_id, period.name)}>
                  Historial
                </DropdownMenuItem>
                {period.adjustment ? (
                  <DropdownMenuItem onClick={() => onRestoreTemplate(period.budget_id)}>
                    Restaurar plantilla esta quincena
                  </DropdownMenuItem>
                ) : null}
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  className="text-destructive focus:text-destructive"
                  onClick={() => onOpenDeactivate(period.budget_id)}
                >
                  <Trash2 className="mr-2 h-4 w-4" />
                  Desactivar
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-9"
              onClick={onToggle}
              aria-label={expanded ? 'Ocultar detalle' : 'Ver detalle'}
            >
              <ChevronDown
                className={cn(
                  'h-4 w-4 transition-transform duration-200 ease-out motion-reduce:transition-none',
                  expanded && 'rotate-180',
                )}
              />
            </Button>
          </div>
        </div>
        <div className="mt-2 flex items-center justify-between gap-3">
          <Badge variant="outline" className="font-normal">
            {BUDGET_FREQUENCY_LABELS[period.frequency as BudgetFrequency] ?? period.frequency}
          </Badge>
          <p className={cn('text-sm font-sans font-semibold tabular-nums', remainingTone)}>
            {remaining < 0 ? 'Excedido ' : 'Restante '}
            {formatCurrency(Math.abs(remaining))}
          </p>
        </div>
        {warning ? (
          <div className={cn('mt-2 rounded-md px-3 py-2 text-xs', STATUS_BADGE_CLASS.pending)}>
            Has usado {Math.round(percent)}% de tu presupuesto.
          </div>
        ) : null}
        {over ? (
          <div className="mt-2 rounded-md border border-destructive/35 bg-destructive/10 px-3 py-2 text-xs text-destructive">
            Ya excediste este presupuesto.
          </div>
        ) : null}
      </div>
      {expanded ? (
        <div className={cn('border-t border-border/60 bg-muted/20 p-4', DETAIL_REVEAL_CLASS)}>
          <BudgetPeriodDetail
            period={period}
            context={context}
            cachedGroups={expenseCache.read(period.period_id)}
            onGroupsLoaded={expenseCache.store}
          />
        </div>
      ) : null}
    </article>
  );
}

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
  const [error, setError] = useState<string | null>(null);
  const [periods, setPeriods] = useState<BudgetPeriodItem[]>([]);
  const [templates, setTemplates] = useState<BudgetListItem[]>([]);
  const [expandedPeriodId, setExpandedPeriodId] = useState<number | null>(null);
  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const [editDialogOpen, setEditDialogOpen] = useState(false);
  const [allocDialogOpen, setAllocDialogOpen] = useState(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [selectedBudget, setSelectedBudget] = useState<BudgetListItem | null>(null);
  const [budgetHistory, setBudgetHistory] = useState<{ id: number; name: string } | null>(null);
  const [templateSections, setTemplateSections] = useState({ activeOpen: true, inactiveOpen: false });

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

  const { onPanelPointerDown, onPanelPointerUp, onPanelClickCapture } = useBudgetStatusSwipe(
    status,
    setStatus,
  );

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
    search: isBudgetsView
      ? {
          value: q,
          onChange: handleSearchChange,
          placeholder: 'Buscar presupuesto o categoría',
        }
      : null,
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

    try {
      if (!options?.silent) {
        setLoading(true);
        setError(null);
      }
      const templatesPromise = fetchBudgetTemplates(context);
      if (view === 'templates') {
        const templatesResult = await templatesPromise;
        setTemplates(templatesResult);
        setPeriods([]);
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
            active: true,
            recurrent: true,
          })),
        );
      }
      const templatesResult = await templatesPromise;
      setTemplates(templatesResult);
      setPeriods(periodsResult);
    } catch (err) {
      if (options?.silent) throw err;
      setError(err instanceof Error ? err.message : 'Error al cargar presupuestos');
    } finally {
      setLoading(false);
    }
  }, [context, month, status, view]);

  const restoreQuincenaTemplate = useCallback(
    async (budgetId: number) => {
      try {
        await clearBudgetQuincenaAdjustment(budgetId, getCurrentCalendarFortnightRef(), context);
        toast.success('Plantilla restaurada para esta quincena');
        await loadData({ silent: true });
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'No se pudo restaurar la plantilla');
      }
    },
    [context, loadData],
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

  const recurringTemplates = useMemo(
    () => templates.filter((template) => template.recurrent),
    [templates],
  );
  const activeTemplates = recurringTemplates.filter((template) => template.active);
  const inactiveTemplates = recurringTemplates.filter((template) => !template.active);

  const openTemplateEdit = useCallback((budgetId: number) => {
    const template = templateMap.get(budgetId);
    if (!template) return;
    setFormError(null);
    setSelectedBudget(template);
    setEditDialogOpen(true);
  }, [templateMap]);

  const openTemplateAllocations = useCallback((budgetId: number) => {
    const template = templateMap.get(budgetId);
    if (!template) return;
    setFormError(null);
    setSelectedBudget(template);
    setAllocDialogOpen(true);
  }, [templateMap]);

  const openTemplateDeactivate = useCallback((budgetId: number) => {
    const template = templateMap.get(budgetId);
    if (!template) return;
    setError(null);
    setSelectedBudget(template);
    setDeleteDialogOpen(true);
  }, [templateMap]);

  const handleCreate = useCallback(async (step1: Step1Values, step2: Step2Values) => {
    try {
      setFormError(null);
      await createBudget(
        {
          name: step1.name,
          allocated_amount: step1.allocated_amount,
          frequency: step1.frequency,
          recurrent: step1.recurrent,
          start_date: step1.start_date ?? null,
          end_date: step1.end_date ?? null,
          allocations: step2.allocations,
        },
        context,
      );
      toast.success('Presupuesto creado');
      await loadData();
      if (view !== 'budgets') setView('budgets');
      if (status !== 'active') setStatus('active');
      setCreateDialogOpen(false);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'No se pudo crear el presupuesto';
      setFormError(message);
      throw err;
    }
  }, [context, loadData, setStatus, setView, status, view]);

  const handleDeactivate = useCallback(async () => {
    if (!selectedBudget) return;
    try {
      await deleteBudget(selectedBudget.id, context);
      toast.success(
        selectedBudget.recurrent
          ? 'Plantilla desactivada. El periodo actual sigue; no se generarán más.'
          : 'Presupuesto cancelado.',
      );
      setDeleteDialogOpen(false);
      setSelectedBudget(null);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo completar la acción');
    }
  }, [context, loadData, selectedBudget]);

  const handleReactivateTemplate = useCallback(async (template: BudgetListItem) => {
    try {
      const suggestedDate = todayCalendarDate();
      const effectiveDate =
        window.prompt(
          'Fecha efectiva de reactivación (YYYY-MM-DD). Se activará en el periodo que contiene esa fecha.',
          suggestedDate,
        )?.trim() ?? '';
      if (!effectiveDate) return;
      await setBudgetActive(template.id, true, effectiveDate, context);
      toast.success('Plantilla reactivada');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo reactivar la plantilla');
    }
  }, [context, loadData]);

  const handleUpdateTemplate = useCallback(async (values: Step1Values) => {
    if (!selectedBudget) return;
    try {
      await updateBudgetTemplate(selectedBudget.id, values, context);
      toast.success('Presupuesto actualizado');
      setEditDialogOpen(false);
      setSelectedBudget(null);
      await loadData();
    } catch (err) {
      const message = err instanceof Error ? err.message : 'No se pudo actualizar el presupuesto';
      setFormError(message);
      throw err;
    }
  }, [context, loadData, selectedBudget]);

  const handleUpdateAllocations = useCallback(async (allocations: Step2Values['allocations']) => {
    if (!selectedBudget) return;
    try {
      await updateBudgetAllocations(selectedBudget.id, allocations, context);
      toast.success('Asignaciones actualizadas');
      setAllocDialogOpen(false);
      setSelectedBudget(null);
      await loadData();
    } catch (err) {
      const message = err instanceof Error ? err.message : 'No se pudieron actualizar las asignaciones';
      setFormError(message);
      throw err;
    }
  }, [context, loadData, selectedBudget]);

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

  return (
    <MobilePullToRefresh onRefresh={handlePullRefresh} ariaLabel="Presupuestos">
    <div className="space-y-5">
      {isBudgetsView ? (
        <ToolbarFiltersPortal>
          <div>
            <p className="mb-1.5 eyebrow text-muted-foreground">
              Orden
            </p>
            <div className="flex flex-wrap gap-2" role="group" aria-label="Ordenar presupuestos">
              {BUDGET_SORT_OPTIONS.map((option) => {
                const isSelected = sort === option.value;
                return (
                  <FilterChip
                    key={option.value}
                    selected={isSelected}
                    onClick={() => handleSortChange(option.value)}
                  >
                    {option.label}
                  </FilterChip>
                );
              })}
            </div>
          </div>
        </ToolbarFiltersPortal>
      ) : null}

      <SegmentedControl
        value={view}
        onValueChange={(value) => setView(parseView(value))}
        ariaLabel="Vista de presupuestos"
        stretch
        className="mx-auto w-full max-w-[22rem]"
        indicatorClassName={MOTION_TABS_INDICATOR_CLASS}
        options={BUDGETS_VIEW_TABS.map((tab) => ({
          value: tab.value,
          label: tab.label,
        }))}
      />

      {error ? (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <div>
            <AlertTitle>No se pudo completar la carga</AlertTitle>
            <AlertDescription>{error}</AlertDescription>
          </div>
        </Alert>
      ) : null}

      {isBudgetsView ? (
          <Card className="gap-0 py-0">
            <div className="flex flex-col items-center gap-3 px-4 pt-4 sm:px-5">
              <SegmentedControl
                value={status}
                onValueChange={(value) => setStatus(parseStatus(value))}
                ariaLabel="Estado de presupuestos"
                stretch
                className="w-full max-w-[22rem]"
                indicatorClassName={MOTION_TABS_INDICATOR_CLASS}
                options={BUDGET_STATUS_TABS.map((tab) => ({
                  value: tab.value,
                  label: tab.label,
                }))}
              />
              {status === 'history' ? (
                <div className="flex items-center rounded-lg border border-border/60 bg-card px-1 py-0.5">
                  <Button variant="ghost" size="icon" className="size-8" onClick={() => moveMonth(-1)} aria-label="Mes anterior">
                    <ChevronLeft className="h-4 w-4" />
                  </Button>
                  <p className="min-w-28 text-center text-sm">
                    {formatMonthHeading(selectedMonth, selectedYear)}
                  </p>
                  <Button variant="ghost" size="icon" className="size-8" onClick={() => moveMonth(1)} disabled={isCurrentMonth} aria-label="Mes siguiente">
                    <ChevronRight className="h-4 w-4" />
                  </Button>
                </div>
              ) : null}
            </div>
            <CardContent className="p-0">
              <div
                role="tabpanel"
                aria-label={BUDGET_STATUS_TABS.find((tab) => tab.value === status)?.label}
                className="mt-4 touch-pan-y border-t border-border/60"
                onPointerDown={onPanelPointerDown}
                onPointerUp={onPanelPointerUp}
                onPointerCancel={onPanelPointerUp}
                onClickCapture={onPanelClickCapture}
              >
            {loading ? (
              <div className="space-y-2 p-4 sm:p-5">
                {Array.from({ length: 4 }).map((_, index) => (
                  <Skeleton key={index} className="h-24 w-full rounded-lg" />
                ))}
              </div>
            ) : pagedRows.length === 0 ? (
              <BudgetsEmpty
                title="No hay presupuestos para este filtro"
                description="Cambia el estado, ajusta búsqueda o crea un presupuesto."
              />
            ) : (
              <div>
                {pagedRows.map((period) => (
                  <BudgetRow
                    key={period.period_id}
                    period={period}
                    expanded={expandedPeriodId === period.period_id}
                    onToggle={() =>
                      setExpandedPeriodId((current) => (current === period.period_id ? null : period.period_id))
                    }
                    onOpenEdit={openTemplateEdit}
                    onOpenAllocations={openTemplateAllocations}
                    onOpenDeactivate={openTemplateDeactivate}
                    onOpenHistory={(id, name) => setBudgetHistory({ id, name })}
                    onRestoreTemplate={restoreQuincenaTemplate}
                    context={context}
                    expenseCache={expenseCache}
                  />
                ))}
                <div className="flex items-center justify-between p-4 text-sm text-muted-foreground sm:p-5">
                  <p>
                    Página {safePage} de {totalPages}
                  </p>
                  <div className="flex items-center gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-8"
                      disabled={safePage <= 1}
                      onClick={() =>
                        updateQuery((next) => setQueryValue(next, 'page', safePage - 1 <= 1 ? null : String(safePage - 1)))
                      }
                    >
                      Anterior
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-8"
                      disabled={safePage >= totalPages}
                      onClick={() =>
                        updateQuery((next) => setQueryValue(next, 'page', String(safePage + 1)))
                      }
                    >
                      Siguiente
                    </Button>
                  </div>
                </div>
              </div>
            )}
              </div>
            </CardContent>
          </Card>
      ) : (
        <Card className="gap-0 py-0">
          <CardContent className="space-y-5 p-4 sm:p-5">
            {loading ? (
              <div className="space-y-2">
                {Array.from({ length: 5 }).map((_, index) => (
                  <Skeleton key={index} className="h-16 w-full rounded-lg" />
                ))}
              </div>
            ) : recurringTemplates.length === 0 ? (
              <BudgetsEmpty
                title="No hay plantillas recurrentes"
                description="Crea un presupuesto recurrente para administrarlo aquí."
              />
            ) : (
              <>
                <section className="space-y-2">
                  <button
                    type="button"
                    className="flex w-full items-center justify-between rounded-lg border border-border/60 bg-muted/20 px-3 py-2 text-left"
                    onClick={() =>
                      setTemplateSections((current) => ({ ...current, activeOpen: !current.activeOpen }))
                    }
                  >
                    <span className="text-sm font-semibold">Plantillas activas ({activeTemplates.length})</span>
                    <ChevronDown className={cn('h-4 w-4 transition-transform', templateSections.activeOpen && 'rotate-180')} />
                  </button>
                  {templateSections.activeOpen ? (
                    <div className="divide-y divide-border/60 rounded-lg border border-border/60">
                      {activeTemplates.map((template) => (
                        <div key={template.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-semibold">{template.name}</p>
                            <p className="text-xs text-muted-foreground">
                              {BUDGET_FREQUENCY_LABELS[template.frequency as BudgetFrequency] ?? template.frequency}
                            </p>
                          </div>
                          <p className="font-sans text-sm font-semibold tabular-nums">
                            {formatCurrency(template.allocated_amount)}
                          </p>
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button
                                variant="ghost"
                                size="icon"
                                className="size-9"
                                aria-label={`Acciones de ${template.name}`}
                              >
                                <MoreHorizontal className="h-4 w-4" />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              <DropdownMenuItem onClick={() => openTemplateEdit(template.id)}>
                                Editar definición
                              </DropdownMenuItem>
                              <DropdownMenuItem onClick={() => openTemplateAllocations(template.id)}>
                                Editar asignaciones
                              </DropdownMenuItem>
                              <DropdownMenuItem onClick={() => setBudgetHistory({ id: template.id, name: template.name })}>
                                Historial
                              </DropdownMenuItem>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem className="text-destructive focus:text-destructive" onClick={() => openTemplateDeactivate(template.id)}>
                                <Trash2 className="mr-2 h-4 w-4" />
                                Desactivar
                              </DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </div>
                      ))}
                    </div>
                  ) : null}
                </section>

                <section className="space-y-2">
                  <button
                    type="button"
                    className="flex w-full items-center justify-between rounded-lg border border-border/60 bg-muted/20 px-3 py-2 text-left"
                    onClick={() =>
                      setTemplateSections((current) => ({ ...current, inactiveOpen: !current.inactiveOpen }))
                    }
                  >
                    <span className="text-sm font-semibold">Plantillas inactivas ({inactiveTemplates.length})</span>
                    <ChevronDown className={cn('h-4 w-4 transition-transform', templateSections.inactiveOpen && 'rotate-180')} />
                  </button>
                  {templateSections.inactiveOpen ? (
                    <div className="divide-y divide-border/60 rounded-lg border border-border/60">
                      {inactiveTemplates.length === 0 ? (
                        <EmptyState message="No hay plantillas inactivas." className="py-6" />
                      ) : (
                        inactiveTemplates.map((template) => (
                          <div key={template.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-sm font-semibold text-muted-foreground">{template.name}</p>
                              <p className="text-xs text-muted-foreground">
                                {BUDGET_FREQUENCY_LABELS[template.frequency as BudgetFrequency] ?? template.frequency}
                              </p>
                            </div>
                            <p className="font-sans text-sm font-semibold tabular-nums text-muted-foreground">
                              {formatCurrency(template.allocated_amount)}
                            </p>
                            <Button
                              variant="outline"
                              size="sm"
                              className="h-8"
                              onClick={() => handleReactivateTemplate(template)}
                            >
                              <RotateCcw className="mr-2 h-3.5 w-3.5" />
                              Reactivar
                            </Button>
                          </div>
                        ))
                      )}
                    </div>
                  ) : null}
                </section>
              </>
            )}
          </CardContent>
        </Card>
      )}

      {budgetHistory ? (
        <AuditHistoryOverlay
          open
          onOpenChange={(open) => {
            if (!open) setBudgetHistory(null);
          }}
          entityType="Budget"
          entityId={budgetHistory.id}
          title={`Historial: ${budgetHistory.name}`}
        />
      ) : null}
      <BudgetFormDialog
        open={createDialogOpen}
        onOpenChange={(open) => {
          setCreateDialogOpen(open);
          if (!open) setFormError(null);
        }}
        onCreate={handleCreate}
        error={formError && createDialogOpen ? formError : null}
      />

      {selectedBudget ? (
        <>
          <BudgetTemplateFieldsDialog
            open={editDialogOpen}
            onOpenChange={(open) => {
              setEditDialogOpen(open);
              if (!open) {
                setSelectedBudget(null);
                setFormError(null);
              }
            }}
            budget={selectedBudget}
            onSave={handleUpdateTemplate}
            error={formError && editDialogOpen ? formError : null}
          />

          <BudgetAllocationsDialog
            open={allocDialogOpen}
            onOpenChange={(open) => {
              setAllocDialogOpen(open);
              if (!open) {
                setSelectedBudget(null);
                setFormError(null);
              }
            }}
            budget={selectedBudget}
            onSave={handleUpdateAllocations}
            error={formError && allocDialogOpen ? formError : null}
          />

          <ConfirmDeleteDialog
            open={deleteDialogOpen}
            onOpenChange={(open) => {
              setDeleteDialogOpen(open);
              if (!open) setSelectedBudget(null);
            }}
            onConfirm={handleDeactivate}
            title={selectedBudget.recurrent ? 'Desactivar plantilla' : 'Cancelar presupuesto'}
            description={
              selectedBudget.recurrent
                ? 'El periodo actual se mantiene en Activos. Se cancelan periodos futuros y se conserva el historial.'
                : 'El presupuesto dejará de aparecer en activos y quedará en el historial.'
            }
            itemName={selectedBudget.name}
          />
        </>
      ) : null}
    </div>
    </MobilePullToRefresh>
  );
}

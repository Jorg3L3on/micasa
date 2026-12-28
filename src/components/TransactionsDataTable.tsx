'use client';

import { FilterChip } from '@/components/filter-chip';

import { useMemo, useRef, useState, useCallback } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import type { ColumnDef, SortingState } from '@tanstack/react-table';
import EmptyState from '@/components/EmptyState';
import {
  DATA_TABLE_PAGE_SIZE,
  DataTable,
  DataTableColumnHeader,
} from '@/components/ui/data-table';
import { StatusChip } from '@/components/glass/StatusChip';
import {
  CategoryLabel,
  formatCategoryLabel,
} from '@/components/categories/CategoryLabel';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  ToolbarFiltersPortal,
  useRegisterToolbarActions,
  useToolbarFiltersSelectOpenChange,
} from '@/context/toolbar-actions-context';
import {
  GroupedRow,
  OVERLAY_GROUPED_CARD_CLASS,
  OVERLAY_ROW_TRIGGER_CLASS,
  OVERLAY_SECONDARY_BUTTON_CLASS,
  OverlayHint,
} from '@/components/overlay/overlay-form';
import {
  TransactionDetail,
  type TransactionDetailStep,
} from '@/components/transactions/TransactionDetail';
import { Money } from '@/components/money';
import { STATUS_SOFT_CLASS } from '@/lib/status-tone';
import {
  currentCalendarYear,
  formatMonthHeading,
  formatMonthTitle,
} from '@/lib/calendar-dates';
import { markScreenOutdated } from '@/lib/api/data-version';
import { toast } from 'sonner';
import { formatDate, cn } from '@/lib/utils';
import { MobilePullToRefresh } from '@/components/motion/mobile-pull-to-refresh';
import { useOptionalQuickCapture } from '@/components/quick-capture/QuickCaptureHost';
import { resolveTransactionCreateAction } from '@/lib/ui/page-create-action';
import { useTransactionPages } from '@/hooks/use-transaction-pages';
import type {
  TransactionsLoad,
  TransactionsPageRow,
} from '@/types/transactions-page';
import {
  ArrowDownRight,
  ArrowUpRight,
  CloudOff,
  Plus,
  SearchX,
  Wallet,
  X,
} from 'lucide-react';

const ALL_VALUE = '__all__';

const MONTH_OPTIONS = Array.from({ length: 12 }, (_, i) => ({
  value: String(i + 1),
  label: formatMonthTitle(i + 1),
}));

const TYPE_FILTER_CHIPS = [
  { value: ALL_VALUE, label: 'Todos' },
  { value: 'income', label: 'Ingreso' },
  { value: 'expense', label: 'Gasto' },
] as const;

const PERIOD_OPTIONS = [
  { value: 'FIRST', label: 'Primera quincena' },
  { value: 'SECOND', label: 'Segunda quincena' },
] as const;

/** Old links say 1 or 2, and the server still reads them. */
const PERIOD_ALIASES: Record<string, string> = { '1': 'FIRST', '2': 'SECOND' };

/** Newest first is what the server sends when no order is asked for. */
const DEFAULT_SORT = 'date-desc';
const SORT_OPTIONS = [
  { value: DEFAULT_SORT, label: 'Más recientes' },
  { value: 'date-asc', label: 'Más antiguos' },
  { value: 'amount-desc', label: 'Mayor monto' },
  { value: 'amount-asc', label: 'Menor monto' },
  { value: 'description-asc', label: 'Nombre, A a Z' },
  { value: 'description-desc', label: 'Nombre, Z a A' },
] as const;

/** URL values that are not on offer count as no filter, as on the server. */
const knownValue = (value: string | null, options: readonly { value: string }[]) =>
  options.some((option) => option.value === value) ? (value as string) : '';

const compareRows = (id: string, a: TransactionsPageRow, b: TransactionsPageRow) => {
  if (id === 'amount') return Number(a.amount) - Number(b.amount);
  if (id === 'description') {
    return a.description.localeCompare(b.description, 'es', {
      numeric: true,
      sensitivity: 'base',
    });
  }
  return a.date.localeCompare(b.date);
};

const monthHeading = (date: string) =>
  formatMonthHeading(Number(date.slice(5, 7)), Number(date.slice(0, 4)));

const TransactionMobileRow = ({
  transaction,
  heading,
  onOpen,
}: {
  transaction: TransactionsPageRow;
  /** Month title above the first row of each month. */
  heading?: string;
  onOpen: () => void;
}) => {
  const isExpense = transaction.type === 'expense';
  const amount = Math.abs(Number(transaction.amount));

  return (
    <>
      {heading ? (
        <p className="px-3 pt-4 pb-1 text-left text-caption font-semibold text-muted-foreground">
          {heading}
        </p>
      ) : null}
      <button
        type="button"
        onClick={onOpen}
        className="grid w-full min-w-0 max-w-full grid-cols-[2.25rem_minmax(0,1fr)_auto] items-center gap-x-3 px-3 py-3 text-left transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/50"
      >
        <span
          className={cn(
            'flex h-9 w-9 shrink-0 items-center justify-center rounded-lg',
            isExpense ? STATUS_SOFT_CLASS.expense : STATUS_SOFT_CLASS.income,
          )}
          aria-hidden
        >
          {isExpense ? (
            <ArrowDownRight className="h-4 w-4" />
          ) : (
            <ArrowUpRight className="h-4 w-4" />
          )}
        </span>
        <span className="min-w-0">
          <span className="sr-only">{isExpense ? 'Gasto: ' : 'Ingreso: '}</span>
          <span className="block min-w-0 break-words text-body font-medium text-foreground">
            {transaction.description}
          </span>
          <span className="mt-1 block truncate text-caption text-muted-foreground">
            {[
              formatDate(transaction.date),
              transaction.paymentMethod,
              formatCategoryLabel(transaction.category, transaction.categoryIcon),
            ]
              .filter(Boolean)
              .join(' · ')}
          </span>
        </span>
        <Money
          value={isExpense ? -amount : amount}
          size="row"
          tone={isExpense ? 'negative' : 'positive'}
          className="self-center"
        />
      </button>
    </>
  );
};

type TransactionsDataTableProps = {
  load: TransactionsLoad;
};

export default function TransactionsDataTable({
  load,
}: TransactionsDataTableProps) {
  const router = useRouter();
  const searchParams = useSearchParams();

  const month = knownValue(searchParams.get('month'), MONTH_OPTIONS);
  const yearParam = searchParams.get('year') ?? '';
  const year = /^\d{4}$/.test(yearParam) ? yearParam : '';
  const periodParam = searchParams.get('period')?.trim().toUpperCase() ?? '';
  const period = knownValue(PERIOD_ALIASES[periodParam] ?? periodParam, PERIOD_OPTIONS);
  const type = knownValue(searchParams.get('type'), TYPE_FILTER_CHIPS);

  const [categoryFilter, setCategoryFilter] = useState(ALL_VALUE);
  const [paymentMethodFilter, setPaymentMethodFilter] = useState(ALL_VALUE);
  const [searchQuery, setSearchQuery] = useState('');
  const [sorting, setSorting] = useState<SortingState>([]);
  const [filtersOpen, setFiltersOpen] = useState(false);

  const pages = useTransactionPages(load, {
    search: searchQuery,
    category: categoryFilter === ALL_VALUE ? null : categoryFilter,
    paymentMethod: paymentMethodFilter === ALL_VALUE ? null : paymentMethodFilter,
    sort: sorting[0] ?? null,
  });

  const yearOptions = useMemo(() => {
    const newest = currentCalendarYear() + 1;
    const years = Array.from({ length: 7 }, (_, i) => String(newest - i));
    return year && !years.includes(year) ? [...years, year].sort().reverse() : years;
  }, [year]);

  const categories = pages.first?.categories ?? [];
  const paymentMethods = pages.first?.paymentMethods ?? [];

  // Another type or month can leave a chosen option out of the list: drop that
  // filter, or it would keep hiding rows from a control that no longer shows it.
  if (
    pages.first &&
    categoryFilter !== ALL_VALUE &&
    !categories.some(({ name }) => name === categoryFilter)
  ) {
    setCategoryFilter(ALL_VALUE);
  }
  if (
    pages.first &&
    paymentMethodFilter !== ALL_VALUE &&
    !paymentMethods.includes(paymentMethodFilter)
  ) {
    setPaymentMethodFilter(ALL_VALUE);
  }

  // Short histories arrive whole, so filtering them needs no request.
  const allRows = pages.complete ? pages.first?.rows : undefined;
  const filteredTransactions = useMemo(() => {
    let result = allRows ?? [];
    const query = searchQuery.trim().toLowerCase();
    if (query) {
      result = result.filter((t) =>
        t.description.toLowerCase().includes(query),
      );
    }
    if (categoryFilter !== ALL_VALUE) {
      result = result.filter((t) => t.category === categoryFilter);
    }
    if (paymentMethodFilter !== ALL_VALUE) {
      result = result.filter((t) => t.paymentMethod === paymentMethodFilter);
    }
    const order = sorting[0];
    if (order) {
      const direction = order.desc ? -1 : 1;
      result = [...result].sort((a, b) => direction * compareRows(order.id, a, b));
    }
    return result;
  }, [allRows, searchQuery, categoryFilter, paymentMethodFilter, sorting]);

  // Other rows or another order start at page 1.
  const [memoryPage, setMemoryPage] = useState({ rows: filteredTransactions, index: 0 });
  if (memoryPage.rows !== filteredTransactions) {
    setMemoryPage({ rows: filteredTransactions, index: 0 });
  }
  const pageStart = memoryPage.index * DATA_TABLE_PAGE_SIZE;
  const visibleRows = pages.complete
    ? filteredTransactions.slice(pageStart, pageStart + DATA_TABLE_PAGE_SIZE)
    : pages.rows;

  const listRef = useRef<HTMLDivElement>(null);
  const handlePageChange = (next: number) => {
    if (pages.complete) setMemoryPage({ rows: filteredTransactions, index: next });
    else pages.goToPage(next);
    // The pager sits below the rows: the next page starts from its first one.
    const list = listRef.current;
    if (list && list.getBoundingClientRect().top < 0) list.scrollIntoView({ block: 'start' });
  };

  const sortedByDate = !sorting[0] || sorting[0].id === 'date';
  const headings = new Map<TransactionsPageRow, string>();
  if (sortedByDate) {
    let last = '';
    for (const row of visibleRows) {
      const title = monthHeading(row.date);
      if (title !== last) headings.set(row, title);
      last = title;
    }
  }

  const [detail, setDetail] = useState<{
    row: TransactionsPageRow;
    step: TransactionDetailStep | null;
  } | null>(null);
  const openDetail = (row: TransactionsPageRow) => setDetail({ row, step: 'view' });
  const handleDetailChanged = () => {
    pages.reload().catch((error: unknown) => {
      console.error('Error refreshing transactions:', error);
      markScreenOutdated();
      toast.error('Se guardó, pero la lista no se pudo actualizar. Recarga para verla al día.');
    });
  };

  const handleServerFilter = useCallback(
    (field: string, value: string) => {
      const newParams = new URLSearchParams(searchParams.toString());
      if (value && value !== ALL_VALUE) {
        newParams.set(field, value);
      } else {
        newParams.delete(field);
        if (field === 'month' || field === 'year') {
          newParams.delete('period');
        }
      }
      // Replace, so Back leaves the page instead of undoing filters one by one.
      router.replace(
        `/transactions${newParams.toString() ? `?${newParams.toString()}` : ''}`,
        { scroll: false },
      );
    },
    [router, searchParams],
  );

  const optionLabel = (
    options: readonly { value: string; label: string }[],
    value: string,
  ) => options.find((option) => option.value === value)?.label ?? value;

  /** What the "Filtros" badge counts. The search shows in its own field. */
  const activeFilters = [
    type && {
      key: 'type',
      label: optionLabel(TYPE_FILTER_CHIPS, type),
      clear: () => handleServerFilter('type', ALL_VALUE),
    },
    month && {
      key: 'month',
      label: optionLabel(MONTH_OPTIONS, month),
      clear: () => handleServerFilter('month', ALL_VALUE),
    },
    year && {
      key: 'year',
      label: year,
      clear: () => handleServerFilter('year', ALL_VALUE),
    },
    period && {
      key: 'period',
      label: optionLabel(PERIOD_OPTIONS, period),
      clear: () => handleServerFilter('period', ALL_VALUE),
    },
    categoryFilter !== ALL_VALUE && {
      key: 'category',
      label: categoryFilter,
      clear: () => setCategoryFilter(ALL_VALUE),
    },
    paymentMethodFilter !== ALL_VALUE && {
      key: 'wallet',
      label: paymentMethodFilter,
      clear: () => setPaymentMethodFilter(ALL_VALUE),
    },
  ].filter((filter) => typeof filter === 'object');

  const isSearching = searchQuery.trim() !== '';
  const hasActiveFilters = isSearching || activeFilters.length > 0;

  const handleClearAllFilters = () => {
    setSearchQuery('');
    setCategoryFilter(ALL_VALUE);
    setPaymentMethodFilter(ALL_VALUE);
    const next = new URLSearchParams();
    const ownerType = searchParams.get('ownerType');
    const ownerId = searchParams.get('ownerId');
    if (ownerType) next.set('ownerType', ownerType);
    if (ownerId) next.set('ownerId', ownerId);
    router.replace(
      `/transactions${next.toString() ? `?${next.toString()}` : ''}`,
      { scroll: false },
    );
  };

  const handleFiltersSelectOpenChange = useToolbarFiltersSelectOpenChange();
  const quickCapture = useOptionalQuickCapture();
  const transactionCreate = resolveTransactionCreateAction(type);
  const transactionCreateIcon = useMemo(
    () => <Plus data-icon="inline-start" />,
    [],
  );

  const handleCreateTransaction = useCallback(() => {
    if (!quickCapture) return;
    if (transactionCreate.kind === 'expense') {
      quickCapture.openExpense();
      return;
    }
    if (transactionCreate.kind === 'income') {
      quickCapture.openIncome();
      return;
    }
    quickCapture.open();
  }, [quickCapture, transactionCreate.kind]);

  useRegisterToolbarActions({
    search: {
      value: searchQuery,
      onChange: setSearchQuery,
      placeholder: 'Buscar por descripción',
    },
    filters: {
      open: filtersOpen,
      onOpenChange: setFiltersOpen,
      activeCount: activeFilters.length,
    },
    primaryAction: quickCapture
      ? {
          label: transactionCreate.label,
          onClick: handleCreateTransaction,
          icon: transactionCreateIcon,
        }
      : null,
  });

  const columns = useMemo<ColumnDef<TransactionsPageRow>[]>(
    () => [
      {
        accessorKey: 'date',
        meta: { label: 'Fecha' },
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title="Fecha" className="-ml-3" />
        ),
        cell: ({ row }) => (
          <span className="whitespace-nowrap text-sm">
            {formatDate(row.original.date)}
          </span>
        ),
      },
      {
        accessorKey: 'description',
        meta: { label: 'Descripción' },
        header: ({ column }) => (
          <DataTableColumnHeader column={column} title="Descripción" className="-ml-3" />
        ),
        cell: ({ row }) => (
          <div className="flex items-center gap-2 min-w-0">
            <span
              className={cn(
                'flex h-6 w-6 items-center justify-center rounded-md shrink-0',
                row.original.type === 'expense'
                  ? STATUS_SOFT_CLASS.expense
                  : STATUS_SOFT_CLASS.income,
              )}
            >
              {row.original.type === 'expense' ? (
                <ArrowDownRight className="h-3.5 w-3.5" data-icon="inline-start" />
              ) : (
                <ArrowUpRight className="h-3.5 w-3.5" data-icon="inline-start" />
              )}
            </span>
            <span
              className="min-w-0 whitespace-normal break-words font-medium"
              title={row.original.description}
            >
              {row.original.description}
            </span>
          </div>
        ),
      },
      {
        accessorKey: 'amount',
        meta: { label: 'Monto' },
        header: ({ column }) => (
          <div className="flex justify-end">
            <DataTableColumnHeader column={column} title="Monto" className="-mr-3 ml-0" />
          </div>
        ),
        cell: ({ row }) => {
          const t = row.original;
          return (
            <Money
              value={t.type === 'expense' ? -Math.abs(Number(t.amount)) : Math.abs(Number(t.amount))}
              size="row"
              tone={t.type === 'expense' ? 'negative' : 'positive'}
              className="block text-right"
            />
          );
        },
      },
      {
        accessorKey: 'category',
        header: 'Categoría',
        cell: ({ row }) => {
          if (!row.original.category) return null;
          return (
            <CategoryLabel
              name={row.original.category}
              icon={row.original.categoryIcon}
              className="text-sm"
            />
          );
        },
      },
      {
        accessorKey: 'paymentMethod',
        header: 'Billetera',
        cell: ({ row }) => (
          <span className="text-muted-foreground text-sm whitespace-nowrap flex items-center gap-1.5">
            <Wallet className="h-3.5 w-3.5" data-icon="inline-start" />
            {row.original.paymentMethod}
          </span>
        ),
      },
      {
        accessorKey: 'type',
        header: 'Tipo',
        cell: ({ row }) => {
          const isExpense = row.original.type === 'expense';
          return (
            <StatusChip tone={isExpense ? 'expense' : 'income'}>
              {isExpense ? 'Gasto' : 'Ingreso'}
            </StatusChip>
          );
        },
      },
    ],
    [],
  );

  const emptyMessage = pages.failed ? (
    <EmptyState
      icon={CloudOff}
      message="No se pudieron cargar los movimientos."
      description="Revisa tu conexión e intenta de nuevo."
      className="py-8"
      action={{
        label: pages.retrying ? 'Reintentando…' : 'Reintentar',
        onClick: pages.retry,
        variant: 'outline',
      }}
    />
  ) : pages.loading ? (
    'Cargando movimientos…'
  ) : hasActiveFilters ? (
    <EmptyState
      icon={SearchX}
      message="No se encontraron movimientos con los filtros seleccionados."
      className="py-8"
      action={{
        label:
          activeFilters.length === 0
            ? 'Borrar búsqueda'
            : isSearching
              ? 'Limpiar filtros y búsqueda'
              : 'Limpiar filtros',
        onClick: handleClearAllFilters,
        variant: 'outline',
      }}
    />
  ) : (
    <EmptyState
      message="No hay movimientos registrados."
      description="Aquí aparecen tus gastos pagados y tus ingresos."
      className="py-8"
      action={
        quickCapture
          ? { label: 'Agregar gasto', onClick: quickCapture.openExpense }
          : undefined
      }
    />
  );

  return (
    <MobilePullToRefresh onRefresh={pages.reload} ariaLabel="Operaciones">
    <div className="space-y-5">
      <ToolbarFiltersPortal>
        <div className="flex flex-col gap-4">
          <div>
            <p className="mb-1.5 px-1 text-xs font-medium text-muted-foreground">Tipo</p>
            <div
              className="flex flex-wrap gap-2"
              role="group"
              aria-label="Filtrar por tipo"
            >
              {TYPE_FILTER_CHIPS.map(({ value, label }) => {
                const selected = (type || ALL_VALUE) === value;
                return (
                  <FilterChip
                    key={value}
                    selected={selected}
                    onClick={() => handleServerFilter('type', value)}
                  >
                    {label}
                  </FilterChip>
                );
              })}
            </div>
          </div>

          <div className={OVERLAY_GROUPED_CARD_CLASS}>
            <GroupedRow label="Mes">
              <Select
                value={month || ALL_VALUE}
                onValueChange={(v) => handleServerFilter('month', v)}
                onOpenChange={handleFiltersSelectOpenChange}
              >
                <SelectTrigger className={OVERLAY_ROW_TRIGGER_CLASS} aria-label="Filtrar por mes">
                  <SelectValue placeholder="Mes" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL_VALUE}>Todos los meses</SelectItem>
                  {MONTH_OPTIONS.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </GroupedRow>
            <GroupedRow label="Año">
              <Select
                value={year || ALL_VALUE}
                onValueChange={(v) => handleServerFilter('year', v)}
                onOpenChange={handleFiltersSelectOpenChange}
              >
                <SelectTrigger className={OVERLAY_ROW_TRIGGER_CLASS} aria-label="Filtrar por año">
                  <SelectValue placeholder="Año" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL_VALUE}>Todos los años</SelectItem>
                  {yearOptions.map((y) => (
                    <SelectItem key={y} value={y}>
                      {y}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </GroupedRow>
            <GroupedRow label="Quincena">
              <Select
                value={period || ALL_VALUE}
                onValueChange={(v) => handleServerFilter('period', v)}
                onOpenChange={handleFiltersSelectOpenChange}
                disabled={!period && !(month && year)}
              >
                <SelectTrigger className={OVERLAY_ROW_TRIGGER_CLASS} aria-label="Filtrar por quincena">
                  <SelectValue placeholder="Quincena" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL_VALUE}>Ambas quincenas</SelectItem>
                  {PERIOD_OPTIONS.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </GroupedRow>
          </div>
          <OverlayHint>
            Un mes son sus dos quincenas: empieza el último día del mes anterior. Para
            elegir quincena, elige mes y año.
          </OverlayHint>

          <div className={OVERLAY_GROUPED_CARD_CLASS}>
            <GroupedRow label="Categoría">
              <Select
                value={categoryFilter}
                onValueChange={setCategoryFilter}
                onOpenChange={handleFiltersSelectOpenChange}
                disabled={categories.length === 0}
              >
                <SelectTrigger className={OVERLAY_ROW_TRIGGER_CLASS} aria-label="Filtrar por categoría">
                  <SelectValue placeholder="Categoría" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL_VALUE}>Todas las categorías</SelectItem>
                  {categories.map(({ name, icon }) => (
                    <SelectItem key={name} value={name}>
                      {formatCategoryLabel(name, icon)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </GroupedRow>
            <GroupedRow label="Billetera">
              <Select
                value={paymentMethodFilter}
                onValueChange={setPaymentMethodFilter}
                onOpenChange={handleFiltersSelectOpenChange}
                disabled={paymentMethods.length === 0}
              >
                <SelectTrigger className={OVERLAY_ROW_TRIGGER_CLASS} aria-label="Filtrar por billetera">
                  <SelectValue placeholder="Billetera" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL_VALUE}>Todas las billeteras</SelectItem>
                  {paymentMethods.map((pm) => (
                    <SelectItem key={pm} value={pm}>
                      {pm}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </GroupedRow>
            <GroupedRow label="Orden">
              <Select
                value={sorting[0] ? `${sorting[0].id}-${sorting[0].desc ? 'desc' : 'asc'}` : DEFAULT_SORT}
                onValueChange={(value) => {
                  const [id, dir] = value.split('-');
                  setSorting(value === DEFAULT_SORT ? [] : [{ id, desc: dir === 'desc' }]);
                }}
                onOpenChange={handleFiltersSelectOpenChange}
              >
                <SelectTrigger className={OVERLAY_ROW_TRIGGER_CLASS} aria-label="Ordenar movimientos">
                  <SelectValue placeholder="Orden" />
                </SelectTrigger>
                <SelectContent>
                  {SORT_OPTIONS.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </GroupedRow>
          </div>

          {hasActiveFilters ? (
            <Button
              type="button"
              variant="outline"
              className={OVERLAY_SECONDARY_BUTTON_CLASS}
              onClick={handleClearAllFilters}
              aria-label="Limpiar filtros de movimientos"
            >
              Limpiar filtros
            </Button>
          ) : null}
        </div>
      </ToolbarFiltersPortal>

      {activeFilters.length > 0 ? (
        <div className="flex flex-wrap gap-2" role="group" aria-label="Filtros activos">
          {activeFilters.map(({ key, label, clear }) => (
            <FilterChip
              key={key}
              selected
              onClick={clear}
              ariaLabel={`Quitar filtro: ${label}`}
              className="max-w-full"
            >
              <span className="truncate">{label}</span>
              <X className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
            </FilterChip>
          ))}
        </div>
      ) : null}

      <div
        ref={listRef}
        className={cn(
          'min-w-0 max-w-full scroll-mt-24 transition-opacity',
          pages.loading && 'opacity-60 delay-150',
        )}
        aria-busy={pages.loading}
      >
        <DataTable
          data={visibleRows}
          columns={columns}
          sorting={sorting}
          onSortingChange={setSorting}
          serverPaging={{
            pageIndex: pages.complete ? memoryPage.index : pages.pageIndex,
            rowCount: pages.complete ? filteredTransactions.length : pages.total,
            onPageChange: handlePageChange,
          }}
          emptyMessage={emptyMessage}
          columnVisibility
          onRowClick={openDetail}
          renderMobileRow={(transaction) => (
            <TransactionMobileRow
              transaction={transaction}
              heading={headings.get(transaction)}
              onOpen={() => openDetail(transaction)}
            />
          )}
        />
      </div>

      {detail ? (
        <TransactionDetail
          row={detail.row}
          step={detail.step}
          onStepChange={(step) => setDetail({ row: detail.row, step })}
          onChanged={handleDetailChanged}
        />
      ) : null}
    </div>
    </MobilePullToRefresh>
  );
}

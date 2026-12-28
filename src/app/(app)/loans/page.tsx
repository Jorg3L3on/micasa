'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { CalendarClock, ChevronsDownUp, ChevronsUpDown, HandCoins, Plus, X } from 'lucide-react';
import { ErrorBanner } from '@/components/error-banner';
import { LoansListSkeleton } from '@/components/loading/page-skeletons';
import type { LoanDialog } from '@/components/loans/dialogs/loan-dialogs-context';
import { CARD_BUTTON_CLASS } from '@/components/loans/loan-look';
import { plural } from '@/components/loans/loan-text';
import {
  describeLoanFilters,
  filterLoans,
  LoanFiltersPanel,
  NO_LOAN_FILTERS,
  type LoanFilters,
} from '@/components/loans/LoanFiltersPanel';
import { LenderRow, type LenderRowActions } from '@/components/loans/LenderRow';
import { LoansMonthlyChart } from '@/components/loans/LoansMonthlyChart';
import { LoansEmptyState, LoansErrorState } from '@/components/loans/LoansStates';
import { LoansDebtCard, LoansFortnightCard } from '@/components/loans/LoansSummary';
import { SettledLendersCard } from '@/components/loans/SettledLendersCard';
import { UpcomingLoanPayments } from '@/components/loans/UpcomingLoanPayments';
import {
  AURA_TAB_INDICATOR_CLASS,
  GLASS_TAB_ACTIVE_LABEL_CLASS,
  MONTHLY_LIQUID_PANEL_CLASS,
} from '@/components/monthly/monthly-panel-shell';
import { MobilePullToRefresh } from '@/components/motion/mobile-pull-to-refresh';
import { SectionHeader } from '@/components/section-header';
import { SegmentedControl } from '@/components/segmented-control';
import { useFinanceContext } from '@/context/finance-context';
import {
  ToolbarFiltersPortal,
  useRegisterToolbarActions,
} from '@/context/toolbar-actions-context';
import { useHydrationSafeTodayYmd } from '@/hooks/use-hydration-safe-today-ymd';
import { clientFetchFromApi } from '@/lib/api/client-fetch';
import { listLenders } from '@/lib/api/lenders';
import { listLoans } from '@/lib/api/loans';
import { getPaymentMethodOptions } from '@/lib/api/wallets';
import {
  buildLoanMonths,
  groupLoansByLender,
  groupUpcomingPayments,
  listMonthPayments,
  listSettledLenders,
  summarizeFortnightDue,
  summarizeGroups,
} from '@/lib/finance/loans-overview';
import { PAGE_CREATE_ACTION } from '@/lib/ui/page-create-action';
import { cn } from '@/lib/utils';
import type { IncomeTemplateListItem, PaymentMethodOption } from '@/types/catalog';
import type { LenderListItem } from '@/types/lenders';
import type { LoanListItem } from '@/types/loans';
import { emptyLoanContextLists, isCurrentLoanContext } from './loan-context-reset';

const LoanDialogs = dynamic(() => import('@/components/loans/dialogs/LoanDialogs'), {
  ssr: false,
});

type PhoneView = 'lenders' | 'upcoming';

const readId = (value: string | null): number | null => {
  const id = Number(value);
  return value && Number.isInteger(id) && id > 0 ? id : null;
};

export default function LoansPage() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { context } = useFinanceContext();
  const todayYmd = useHydrationSafeTodayYmd();
  const contextKeyRef = useRef(`${context.type}:${context.id}`);
  const [loans, setLoans] = useState<LoanListItem[]>([]);
  const [lenders, setLenders] = useState<LenderListItem[]>([]);
  const [wallets, setWallets] = useState<PaymentMethodOption[]>([]);
  const [incomeTemplates, setIncomeTemplates] = useState<IncomeTemplateListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [filters, setFilters] = useState<LoanFilters>(NO_LOAN_FILTERS);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [phoneView, setPhoneView] = useState<PhoneView>('lenders');
  const [openKeys, setOpenKeys] = useState<ReadonlySet<string>>(new Set());
  const [dialogs, setDialogs] = useState<readonly LoanDialog[]>([]);
  const [dialogsMounted, setDialogsMounted] = useState(false);

  const openDialog = useCallback((dialog: LoanDialog) => {
    setDialogsMounted(true);
    setDialogs([dialog]);
  }, []);

  const loadData = useCallback(
    async (options?: { silent?: boolean }) => {
      const nextKey = `${context.type}:${context.id}`;
      if (contextKeyRef.current !== nextKey) {
        contextKeyRef.current = nextKey;
        const cleared = emptyLoanContextLists();
        setLoans(cleared.loans);
        setLenders(cleared.lenders);
        setWallets(cleared.wallets);
        setIncomeTemplates(cleared.incomeTemplates);
        setLoadError(null);
        setFilters(NO_LOAN_FILTERS);
        setOpenKeys(new Set());
        setDialogs([]);
      }
      if (context.type === 'user' && context.id === 0) {
        setLoading(false);
        return;
      }
      if (!options?.silent) setLoading(true);
      try {
        const [loanData, lenderData, walletData, templateData] = await Promise.all([
          listLoans(context),
          listLenders(context),
          getPaymentMethodOptions(context),
          clientFetchFromApi<IncomeTemplateListItem[]>(
            '/api/income-templates',
            undefined,
            context,
          ),
        ]);
        if (!isCurrentLoanContext(contextKeyRef.current, nextKey)) return;
        setLoans(loanData);
        setLenders(lenderData);
        setWallets(walletData);
        setIncomeTemplates(templateData.filter((template) => template.active));
        setLoadError(null);
      } catch (error) {
        if (!isCurrentLoanContext(contextKeyRef.current, nextKey)) return;
        setLoadError(
          error instanceof Error ? error.message : 'No se pudieron cargar préstamos',
        );
      } finally {
        if (isCurrentLoanContext(contextKeyRef.current, nextKey)) setLoading(false);
      }
    },
    [context],
  );

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const refresh = useCallback(() => loadData({ silent: true }), [loadData]);

  // Links from other pages: ?loanId= opens the loan, ?lenderId= opens its payment.
  const loanIdParam = searchParams.get('loanId');
  const lenderIdParam = searchParams.get('lenderId');
  const linkKey = loanIdParam || lenderIdParam ? `${loanIdParam}:${lenderIdParam}` : null;
  const handledLinkRef = useRef<string | null>(null);
  useEffect(() => {
    if (!linkKey) {
      handledLinkRef.current = null;
      return;
    }
    if (handledLinkRef.current === linkKey) return;
    const loan = loans.find((row) => row.id === readId(loanIdParam));
    const lender = lenders.find((row) => row.id === readId(lenderIdParam));
    if (loan) openDialog({ kind: 'detail', loanId: loan.id });
    else if (lender?.payWindow.canPay) openDialog({ kind: 'pay', lenderId: lender.id });
    else return;
    handledLinkRef.current = linkKey;
  }, [lenderIdParam, lenders, linkKey, loanIdParam, loans, openDialog]);

  useEffect(() => {
    if (dialogs.length > 0 || !linkKey || handledLinkRef.current !== linkKey) return;
    const next = new URLSearchParams(searchParams.toString());
    next.delete('loanId');
    next.delete('lenderId');
    const query = next.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  }, [dialogs.length, linkKey, pathname, router, searchParams]);

  const fundingWallets = useMemo(
    () => wallets.filter((row) => row.type === 'CASH' || row.type === 'DEBIT_CARD'),
    [wallets],
  );

  // The figures on top always cover every active loan; filters only touch the list.
  const active = useMemo(
    () => groupLoansByLender(lenders, loans, 'ACTIVE', todayYmd),
    [lenders, loans, todayYmd],
  );
  const totals = useMemo(() => summarizeGroups(active), [active]);
  const upcoming = useMemo(() => groupUpcomingPayments(active, todayYmd), [active, todayYmd]);
  const due = useMemo(() => summarizeFortnightDue(upcoming), [upcoming]);
  const months = useMemo(() => buildLoanMonths(active, todayYmd), [active, todayYmd]);
  const settled = useMemo(
    () => listSettledLenders(lenders, loans, todayYmd),
    [lenders, loans, todayYmd],
  );
  const hasMonthPayments = useMemo(
    () => listMonthPayments(active, todayYmd).length > 0,
    [active, todayYmd],
  );
  const visible = useMemo(
    () => groupLoansByLender(lenders, filterLoans(loans, filters), filters.status, todayYmd),
    [filters, lenders, loans, todayYmd],
  );
  const lendersWithLoans = useMemo(
    () => lenders.filter((row) => row.loans.length > 0),
    [lenders],
  );

  const filterTexts = describeLoanFilters(filters, lenders);
  const openVisible = visible.filter((group) => openKeys.has(group.key));
  const allOpen = visible.length > 0 && openVisible.length === visible.length;
  const focused =
    filters.status === 'ACTIVE' && openVisible.length === 1
      ? (active.find((group) => group.key === openVisible[0]!.key) ?? null)
      : null;
  const toggleAll = () =>
    setOpenKeys(allOpen ? new Set() : new Set(visible.map((group) => group.key)));
  const toggle = (key: string) =>
    setOpenKeys((current) => {
      const next = new Set(current);
      if (!next.delete(key)) next.add(key);
      return next;
    });

  const clearFilters = useCallback(() => setFilters(NO_LOAN_FILTERS), []);
  const openCreate = useCallback(() => openDialog({ kind: 'create' }), [openDialog]);
  const primaryIcon = useMemo(() => <Plus data-icon="inline-start" />, []);
  const overflowItems = useMemo(
    () => [
      {
        key: 'new-lender',
        label: 'Agregar prestamista',
        onClick: () => openDialog({ kind: 'lender' }),
      },
      ...(hasMonthPayments
        ? [
            {
              key: 'month-pay',
              label: 'Pagar todo el mes',
              onClick: () => openDialog({ kind: 'month', external: false }),
            },
            {
              key: 'month-paid',
              label: 'Marcar el mes como pagado',
              onClick: () => openDialog({ kind: 'month', external: true }),
            },
          ]
        : []),
    ],
    [hasMonthPayments, openDialog],
  );
  useRegisterToolbarActions({
    filters: {
      open: filtersOpen,
      onOpenChange: setFiltersOpen,
      activeCount: filterTexts.length,
      onClear: clearFilters,
    },
    primaryAction: {
      label: PAGE_CREATE_ACTION.loan.label,
      onClick: openCreate,
      icon: primaryIcon,
    },
    overflow: { items: overflowItems },
  });

  const rowActions: LenderRowActions = {
    onOpenLoan: (loan) => openDialog({ kind: 'detail', loanId: loan.id }),
    onPay: ({ lenderId }) => lenderId && openDialog({ kind: 'pay', lenderId }),
    onPayoff: ({ lenderId }) => lenderId && openDialog({ kind: 'payoff', lenderId }),
    onHistory: ({ lenderId }) => openDialog({ kind: 'history', lenderId }),
    onUndoLast: ({ lenderId }) => lenderId && openDialog({ kind: 'undo', lenderId }),
    onMerge: ({ lenderId }) => lenderId && openDialog({ kind: 'merge', lenderId }),
    onSplit: ({ lenderId }) => lenderId && openDialog({ kind: 'split', lenderId }),
  };

  const ToggleAllIcon = allOpen ? ChevronsDownUp : ChevronsUpDown;
  const toggleAllText = allOpen ? 'Cerrar todos' : 'Abrir todos';
  const hiddenOnPhone = (view: PhoneView) => (phoneView === view ? undefined : 'max-xl:hidden');

  return (
    <MobilePullToRefresh onRefresh={refresh} ariaLabel="Préstamos">
      <ToolbarFiltersPortal>
        <LoanFiltersPanel
          filters={filters}
          onChange={setFilters}
          lenders={lendersWithLoans}
          resultCount={visible.length}
          onDone={() => setFiltersOpen(false)}
        />
      </ToolbarFiltersPortal>

      {loadError && loans.length > 0 ? (
        <ErrorBanner className="mb-3 items-center">
          <span className="flex flex-wrap items-center justify-between gap-2">
            No se pudieron actualizar los préstamos.
            <button
              type="button"
              className="min-h-11 px-2 font-semibold underline underline-offset-4"
              onClick={() => void loadData()}
            >
              Reintentar
            </button>
          </span>
        </ErrorBanner>
      ) : null}

      {loans.length === 0 ? (
        loading ? (
          <LoansListSkeleton />
        ) : loadError ? (
          <LoansErrorState onRetry={() => void loadData()} />
        ) : (
          <LoansEmptyState actionLabel={PAGE_CREATE_ACTION.loan.label} onAdd={openCreate} />
        )
      ) : (
        <div
          className={cn(
            'flex flex-col gap-3 xl:grid xl:grid-cols-6 xl:grid-rows-[auto_auto_1fr] xl:items-start xl:gap-4',
            loading && 'opacity-60 transition-opacity',
          )}
        >
          <LoansDebtCard
            groups={active}
            totals={totals}
            focusedKey={focused?.key ?? null}
            className="xl:col-span-3 xl:self-stretch"
          />
          <LoansFortnightCard
            due={due}
            onOpen={() => setPhoneView('upcoming')}
            className="xl:hidden"
          />

          <div className="mt-1 flex items-center gap-2 xl:hidden">
            <SegmentedControl
              value={phoneView}
              onValueChange={(value) => setPhoneView(value as PhoneView)}
              ariaLabel="Qué ver de tus préstamos"
              stretch
              className="min-w-0 flex-1"
              wrapperClassName="w-full"
              listClassName="w-full"
              triggerClassName="min-w-0 px-2"
              indicatorClassName={AURA_TAB_INDICATOR_CLASS}
              activeLabelClassName={GLASS_TAB_ACTIVE_LABEL_CLASS}
              options={[
                { value: 'lenders', label: 'Prestamistas' },
                { value: 'upcoming', label: 'Próximos pagos' },
              ]}
            />
            {phoneView === 'lenders' && visible.length > 0 ? (
              <button
                type="button"
                aria-label={toggleAllText}
                aria-pressed={allOpen}
                onClick={toggleAll}
                className={cn(CARD_BUTTON_CLASS, 'size-11 px-0')}
              >
                <ToggleAllIcon aria-hidden className="size-4" />
              </button>
            ) : null}
          </div>

          <section
            data-loans-list
            aria-label="Prestamistas"
            className={cn('xl:col-span-4 xl:row-start-2', hiddenOnPhone('lenders'))}
          >
            <SectionHeader
              icon={HandCoins}
              title={plural(visible.length, 'prestamista', 'prestamistas')}
              className="mb-3 items-center max-xl:hidden [&>div:first-child]:items-center"
              actions={
                visible.length > 0 ? (
                  <button
                    type="button"
                    onClick={toggleAll}
                    className={cn(CARD_BUTTON_CLASS, 'min-h-9 rounded-full text-xs')}
                  >
                    <ToggleAllIcon aria-hidden className="size-3.5" />
                    {toggleAllText}
                  </button>
                ) : undefined
              }
            />
            {filterTexts.length > 0 ? (
              <button
                type="button"
                onClick={clearFilters}
                aria-label={`Quitar filtros: ${filterTexts.join(', ')}`}
                className={cn(CARD_BUTTON_CLASS, 'mb-2.5 rounded-full')}
              >
                {filterTexts.join(', ')}
                <X aria-hidden className="size-3.5 text-muted-foreground" />
              </button>
            ) : null}
            {visible.length === 0 ? (
              <p
                className={cn(
                  MONTHLY_LIQUID_PANEL_CLASS,
                  'px-4 py-8 text-center text-sm text-muted-foreground',
                )}
              >
                {filterTexts.length > 0
                  ? 'No hay préstamos con este filtro.'
                  : 'Ya no le debes nada a nadie.'}
              </p>
            ) : (
              <ul className="flex flex-col gap-2.5">
                {visible.map((group) => (
                  <LenderRow
                    key={group.key}
                    group={group}
                    status={filters.status}
                    open={openKeys.has(group.key)}
                    onToggle={() => toggle(group.key)}
                    {...rowActions}
                  />
                ))}
              </ul>
            )}
          </section>

          <aside
            aria-label="Próximos pagos"
            className={cn(
              'xl:col-span-2 xl:col-start-5 xl:row-span-2 xl:row-start-2',
              hiddenOnPhone('upcoming'),
            )}
          >
            <SectionHeader
              icon={CalendarClock}
              title="Próximos pagos"
              className="mb-3 min-h-9 items-center max-xl:hidden [&>div:first-child]:items-center"
            />
            <UpcomingLoanPayments
              groups={upcoming}
              onPay={(lenderId) => openDialog({ kind: 'pay', lenderId })}
            />
          </aside>

          <LoansMonthlyChart
            months={months}
            focused={focused}
            hasOverdue={totals.overdueAmount > 0}
            className="xl:col-span-3 xl:col-start-4 xl:row-start-1 xl:self-stretch"
          />

          {filterTexts.length === 0 ? (
            <div className="empty:hidden xl:col-span-4 xl:row-start-3">
              <SettledLendersCard
                lenders={settled}
                onOpen={({ lenderId }) => openDialog({ kind: 'history', lenderId })}
              />
            </div>
          ) : null}
        </div>
      )}

      {dialogsMounted ? (
        <LoanDialogs
          stack={dialogs}
          onStackChange={setDialogs}
          onRefresh={refresh}
          loans={loans}
          lenders={lenders}
          wallets={wallets}
          fundingWallets={fundingWallets}
          incomeTemplates={incomeTemplates}
          context={context}
          todayYmd={todayYmd}
        />
      ) : null}
    </MobilePullToRefresh>
  );
}

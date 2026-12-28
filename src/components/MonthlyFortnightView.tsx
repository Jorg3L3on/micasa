'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import FortnightColumn from '@/components/FortnightColumn';
import {
  FortnightBudgetDesgloseSection,
  scopeIsAdjusted,
} from '@/components/monthly/FortnightBudgetBreakdown';
import { MonthlyBudgetSidebar } from '@/components/monthly/MonthlyBudgetSidebar';
import { MonthlyPaymentsCalendar } from '@/components/monthly/MonthlyPaymentsCalendar';
import { WalletCarouselPanel } from '@/components/monthly/WalletCarouselPanel';
import {
  PANEL_REFRESH_ERROR,
  useRegisterMonthlyPanelRefresh,
} from '@/components/monthly/monthly-panel-refresh';
import {
  MONTHLY_PANEL_CONTENT_GRID_CLASS,
  MONTHLY_PANEL_MAIN_COLUMN_CLASS,
  MONTHLY_PANEL_SIDEBAR_COLUMN_CLASS,
} from '@/components/monthly/MonthlyPanelLayout';
import { PanelCardSkeleton } from '@/components/loading/page-skeletons';
import EmptyState from '@/components/EmptyState';
import { SectionHeader } from '@/components/section-header';
import { Badge } from '@/components/ui/badge';
import { STATUS_SOFT_CLASS } from '@/lib/status-tone';
import { MONTHLY_LIQUID_PANEL_CLASS } from '@/components/monthly/monthly-panel-shell';
import { AlertCircle, CalendarDays } from 'lucide-react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { useMonthlyPanelPreferences } from '@/components/monthly/MonthlyPanelPreferences';
import { useFinanceContext } from '@/context/finance-context';
import { isGoalWalletType } from '@/domain/payment-method';
import {
  clientFetchFromApi,
  clientReadFromApi,
  isOwnerContextPending,
} from '@/lib/api/client-fetch';
import { expireClientData, isReusable, payloadSeenAt } from '@/lib/api/data-version';
import { getPlannerDuePayments } from '@/lib/api/card-payment-plans';
import { getPlannerLoanPayments } from '@/lib/api/loans';
import { fetchFortnightPanelSlice } from '@/lib/api/monthly-panel';
import type {
  DuePaymentItem,
  PlannerCardChargesSummary,
  PlannerCardStatementDueSummary,
  PlannerOrphanCardPaymentsSummary,
  ReportsSummaryFundingFields,
  TransactionRow,
  WalletListItem,
} from '@/types/catalog';
import type { LoanDuePaymentItem } from '@/types/loans';
import type { FinanceContextType } from '@/types/finance-context';
import type { MonthlyBudgetPanelResult } from '@/types/monthly-budget-panel';
import type { PaymentsCalendarItem } from '@/types/payments-calendar';
import { todayCalendarDate } from '@/lib/calendar-dates';

type FortnightPeriod = 'FIRST' | 'SECOND';

type FortnightSummary = {
  totalIncome: number;
  totalExpense: number;
  totalPaid: number;
  totalUnpaid: number;
  balance: number;
  userIncome?: Array<{
    fortnightId: number;
    userIncome: Array<{ userId: number; userName: string; income: number }>;
  }>;
  incomeItems?: Array<{
    fortnightId: number;
    id: number;
    amount: number;
    source: string | null;
    userName: string | null;
    templateName: string | null;
    categoryId: number | null;
    incomeTemplateId: number | null;
    templateSuggestedAmount: number | null;
    templateCategoryId: number | null;
    templateWalletId: number | null;
    walletId: number | null;
  }>;
  planningExpenseCount?: number;
  planningPaidExpenseCount?: number;
  planningUnpaidExpenseCount?: number;
  cardCharges?: PlannerCardChargesSummary | null;
  planningOrphanCardPayments?: PlannerOrphanCardPaymentsSummary | null;
  planningCardStatementDue?: PlannerCardStatementDueSummary | null;
} & ReportsSummaryFundingFields;

type FortnightBundle = {
  label: string;
  transactions: TransactionRow[];
  summary: FortnightSummary | null;
  fortnightId: number;
  cardDueItems?: DuePaymentItem[];
  loanDueItems?: LoanDuePaymentItem[];
  loadedOnServer?: boolean;
};

export type MonthlyFortnightViewProps = {
  ownerKey: string;
  year: number;
  month: number;
  first: FortnightBundle;
  second: FortnightBundle;
  wallets?: WalletListItem[];
  budgetPanel?: MonthlyBudgetPanelResult | null;
  budgetOwnerQuery?: string;
  paymentsCalendarItems?: PaymentsCalendarItem[];
  todayYmd?: string;
  serverLoadedPeriod: FortnightPeriod;
  loading?: boolean;
};

const planningQuerySuffix = '&exclude_credit_installment=true';

/** Stable defaults — inline `= []` allocates a new array every render and
 *  retriggers the props→state sync effect (Maximum update depth). */
const EMPTY_WALLETS: WalletListItem[] = [];
const EMPTY_PAYMENTS_CALENDAR_ITEMS: PaymentsCalendarItem[] = [];

const fetchFortnightBundleData = async (
  year: number,
  month: number,
  period: FortnightPeriod,
  context: FinanceContextType,
): Promise<Pick<FortnightBundle, 'transactions' | 'summary'>> => {
  const ym = String(month).padStart(2, '0');
  const [transactions, summary] = await Promise.all([
    clientReadFromApi<TransactionRow[]>(
      `/api/transactions?year=${year}&month=${ym}&period=${period}&type=expense${planningQuerySuffix}`,
      context,
      { reuse: true },
    ),
    clientReadFromApi<FortnightSummary>(
      `/api/reports?type=summary&year=${year}&month=${ym}&period=${period}${planningQuerySuffix}`,
      context,
      { reuse: true },
    ),
  ]);
  return { transactions, summary };
};

export default function MonthlyFortnightView({
  ownerKey,
  year,
  month,
  first,
  second,
  wallets = EMPTY_WALLETS,
  budgetPanel = null,
  budgetOwnerQuery = '',
  paymentsCalendarItems = EMPTY_PAYMENTS_CALENDAR_ITEMS,
  todayYmd = todayCalendarDate(),
  serverLoadedPeriod,
  loading = false,
}: MonthlyFortnightViewProps) {
  const { period } = useMonthlyPanelPreferences();
  const { context } = useFinanceContext();
  const ownerPending = isOwnerContextPending(context, ownerKey);

  const [firstBundle, setFirstBundle] = useState(first);
  const [secondBundle, setSecondBundle] = useState(second);
  const [panelWallets, setPanelWallets] = useState(wallets);
  const [panelBudget, setPanelBudget] = useState(budgetPanel);
  const [loadingPeriod, setLoadingPeriod] = useState<FortnightPeriod | null>(
    null,
  );
  const [failedPeriod, setFailedPeriod] = useState<FortnightPeriod | null>(
    null,
  );

  const [summaryFundingRefreshNonce, setSummaryFundingRefreshNonce] =
    useState(0);
  const [calendarRefreshNonce, setCalendarRefreshNonce] = useState(0);

  useEffect(() => {
    setFirstBundle(first);
    setSecondBundle(second);
    setPanelWallets(wallets);
    setPanelBudget(budgetPanel);
  }, [first, second, wallets, budgetPanel, ownerKey]);

  /** Fortnights whose data predates the last refresh; refetched when shown. */
  const staleSlicesRef = useRef(new Set<FortnightPeriod>());
  /** The last refresh wins: an older one may answer with data from before a write. */
  const refreshRunRef = useRef(0);

  const refreshPanelData = useCallback(async () => {
    const run = ++refreshRunRef.current;
    const patchFortnight = (
      target: FortnightPeriod,
      patch: Partial<
        Pick<
          FortnightBundle,
          'transactions' | 'summary' | 'cardDueItems' | 'loanDueItems'
        >
      >,
    ) => {
      const setBundle = target === 'FIRST' ? setFirstBundle : setSecondBundle;
      setBundle((current) => ({ ...current, ...patch }));
    };

    const monthParam = String(month).padStart(2, '0');
    // Only the visible fortnight reloads now; the other one is refetched when
    // the user switches to it (its previous data stays on screen meanwhile).
    const hiddenPeriod: FortnightPeriod = period === 'FIRST' ? 'SECOND' : 'FIRST';
    staleSlicesRef.current.add(hiddenPeriod);
    staleSlicesRef.current.delete(period);
    const [visibleSlice, budget, walletList, cardDues, loanDues] =
      await Promise.allSettled([
        fetchFortnightPanelSlice<FortnightSummary>(
          year,
          month,
          period,
          context,
        ),
        clientFetchFromApi<MonthlyBudgetPanelResult>(
          `/api/monthly/${year}/${monthParam}/budget-panel`,
          undefined,
          context,
        ),
        clientFetchFromApi<WalletListItem[]>(
          '/api/wallets',
          undefined,
          context,
        ),
        getPlannerDuePayments(year, month, context),
        getPlannerLoanPayments(year, month, context),
      ]);
    if (run !== refreshRunRef.current) return;

    if (visibleSlice.status === 'fulfilled') {
      patchFortnight(period, visibleSlice.value);
    }
    if (budget.status === 'fulfilled') {
      setPanelBudget(budget.value);
    }
    if (walletList.status === 'fulfilled') {
      setPanelWallets(walletList.value.filter((wallet) => wallet.active));
    }
    if (cardDues.status === 'fulfilled') {
      patchFortnight('FIRST', { cardDueItems: cardDues.value.first });
      patchFortnight('SECOND', { cardDueItems: cardDues.value.second });
    }
    if (loanDues.status === 'fulfilled') {
      patchFortnight('FIRST', { loanDueItems: loanDues.value.first });
      patchFortnight('SECOND', { loanDueItems: loanDues.value.second });
    }

    // Calendar month is independent of the Panel URL — refresh the viewed month
    // inside the widget rather than forcing Panel-month items.
    setCalendarRefreshNonce((n) => n + 1);

    const failed = [visibleSlice, budget, walletList, cardDues, loanDues].find(
      (result) => result.status === 'rejected',
    );
    if (failed) throw failed.reason;
  }, [context, month, period, year]);

  // A new owner or month starts from server data: nothing is stale.
  useEffect(() => {
    staleSlicesRef.current.clear();
  }, [ownerKey, year, month]);

  useEffect(() => {
    if (!staleSlicesRef.current.has(period)) return;
    staleSlicesRef.current.delete(period);
    let cancelled = false;
    void fetchFortnightPanelSlice<FortnightSummary>(year, month, period, context)
      .then((slice) => {
        if (cancelled) return;
        const setBundle = period === 'FIRST' ? setFirstBundle : setSecondBundle;
        setBundle((current) => ({ ...current, ...slice }));
      })
      .catch((error) => {
        console.error('Error refreshing fortnight data:', error);
      });
    return () => {
      cancelled = true;
    };
  }, [context, month, period, year]);

  useRegisterMonthlyPanelRefresh(refreshPanelData);

  // Back shows the panel as it was: when that is not recent, read it again in
  // place. After a write MonthlyPanelLayout asks for a new page instead.
  const ageCheckedRef = useRef<FortnightBundle | null>(null);
  useEffect(() => {
    if (loading || ownerPending || ageCheckedRef.current === first) return;
    ageCheckedRef.current = first;
    if (isReusable(payloadSeenAt(first))) return;
    refreshPanelData().catch((error) => {
      console.error('Error refreshing panel data:', error);
      toast.error(PANEL_REFRESH_ERROR);
    });
  }, [first, loading, ownerPending, refreshPanelData]);

  const prefetchInactivePeriod = useCallback(
    async (inactivePeriod: FortnightPeriod) => {
      const bundle = inactivePeriod === 'FIRST' ? firstBundle : secondBundle;
      if (bundle.summary != null) return;

      setLoadingPeriod(inactivePeriod);
      setFailedPeriod((current) => (current === inactivePeriod ? null : current));
      try {
        const data = await fetchFortnightBundleData(
          year,
          month,
          inactivePeriod,
          context,
        );
        if (inactivePeriod === 'FIRST') {
          setFirstBundle((prev) => ({ ...prev, ...data }));
        } else {
          setSecondBundle((prev) => ({ ...prev, ...data }));
        }
      } catch (error) {
        console.error('Error loading fortnight data:', error);
        setFailedPeriod(inactivePeriod);
      } finally {
        setLoadingPeriod((current) =>
          current === inactivePeriod ? null : current,
        );
      }
    },
    [context, firstBundle, secondBundle, month, year],
  );

  const inactivePeriod: FortnightPeriod =
    serverLoadedPeriod === 'FIRST' ? 'SECOND' : 'FIRST';
  const inactivePrefetchedRef = useRef(false);

  useEffect(() => {
    inactivePrefetchedRef.current = false;
  }, [ownerKey, year, month, serverLoadedPeriod]);

  useEffect(() => {
    if (loading || ownerPending) return;

    const bundle = period === 'FIRST' ? firstBundle : secondBundle;
    if (bundle.summary == null && failedPeriod !== period) {
      void prefetchInactivePeriod(period);
    }
  }, [
    period,
    firstBundle,
    secondBundle,
    loading,
    ownerPending,
    failedPeriod,
    prefetchInactivePeriod,
  ]);

  useEffect(() => {
    if (loading || ownerPending) return;
    if (inactivePrefetchedRef.current) return;

    const inactiveBundle =
      inactivePeriod === 'FIRST' ? firstBundle : secondBundle;
    if (inactiveBundle.summary != null) {
      inactivePrefetchedRef.current = true;
      return;
    }

    const timeoutId = window.setTimeout(() => {
      inactivePrefetchedRef.current = true;
      void prefetchInactivePeriod(inactivePeriod);
    }, 800);

    return () => window.clearTimeout(timeoutId);
  }, [
    firstBundle,
    inactivePeriod,
    loading,
    ownerPending,
    prefetchInactivePeriod,
    secondBundle,
  ]);

  const activeBundle = period === 'FIRST' ? firstBundle : secondBundle;
  const preferenceScope = `${ownerKey}-${year}-${month}`;

  const handleWalletBalancesPersisted = useCallback(() => {
    setSummaryFundingRefreshNonce((n) => n + 1);
  }, []);

  /** Billeteras card: also refetch the column's Balance/Liquidez summary, like the strip. */
  const refreshPanelAndFunding = useCallback(async () => {
    await refreshPanelData();
    handleWalletBalancesPersisted();
  }, [refreshPanelData, handleWalletBalancesPersisted]);

  /** Viewed quincena for one-quincena budget adjustments (MIC-I19). */
  const budgetAdjustTarget = useMemo(
    () => ({ quincena: { year, month, period }, onSaved: refreshPanelAndFunding }),
    [year, month, period, refreshPanelAndFunding],
  );

  /** Goals live under Metas — panel strip is billeteras only. */
  const stripWallets = useMemo(
    () => panelWallets.filter((w) => !isGoalWalletType(w.type)),
    [panelWallets],
  );

  const columnSkeleton = (
    <div
      className="space-y-4"
      role="status"
      aria-busy="true"
      aria-label="Cargando quincena"
    >
      <div className="grid grid-cols-2 gap-3 sm:gap-4">
        <PanelCardSkeleton bodyClassName="h-8" />
        <PanelCardSkeleton bodyClassName="h-8" />
      </div>
      <PanelCardSkeleton bodyClassName="h-28" />
      <PanelCardSkeleton bodyClassName="h-64" />
    </div>
  );

  const periodOrdinal = period === 'FIRST' ? '1ª' : '2ª';
  const columnError = (
    <section
      className={cn(MONTHLY_LIQUID_PANEL_CLASS, 'space-y-3 p-3 sm:space-y-4 sm:p-4')}
      role="alert"
      aria-label={`No se pudo cargar la ${periodOrdinal} quincena`}
    >
      <SectionHeader
        icon={CalendarDays}
        title={`${periodOrdinal} quincena`}
        subtitle="La quincena no respondió"
        actions={
          <Badge
            variant="outline"
            className={cn(
              'h-5 rounded-full border-transparent px-2 text-caption font-semibold',
              STATUS_SOFT_CLASS.expense,
            )}
          >
            Error
          </Badge>
        }
      />
      <EmptyState
        icon={AlertCircle}
        message={`No se pudo cargar la ${periodOrdinal} quincena`}
        description="Sin valores de respaldo para no decidir con datos incompletos. Revisa tu conexión e inténtalo de nuevo."
        className="py-8"
        action={{
          label: 'Reintentar',
          variant: 'outline',
          onClick: () => {
            expireClientData();
            setFailedPeriod(null);
            void prefetchInactivePeriod(period);
          },
        }}
      />
    </section>
  );

  if (loading) {
    return <div className="space-y-4">{columnSkeleton}</div>;
  }

  const walletCarousel = !ownerPending ? (
    <WalletCarouselPanel
      wallets={stripWallets}
      ownerKey={ownerKey}
      onRefresh={refreshPanelAndFunding}
    />
  ) : null;

  const budgetSidebar = (
    <div className={MONTHLY_PANEL_SIDEBAR_COLUMN_CLASS}>
      {walletCarousel}
      {/* Below xl the budget lives inside Ver desglose (budgetDesglose). */}
      {panelBudget ? (
        <MonthlyBudgetSidebar
          panel={panelBudget}
          ownerQuery={budgetOwnerQuery}
          className="hidden xl:block"
          adjust={budgetAdjustTarget}
        />
      ) : (
        <PanelCardSkeleton bodyClassName="h-40" className="hidden xl:block" />
      )}
      <MonthlyPaymentsCalendar
        key={`${year}-${month}-${ownerKey}`}
        year={year}
        month={month}
        period={period}
        items={paymentsCalendarItems}
        todayYmd={todayYmd}
        refreshNonce={calendarRefreshNonce}
      />
    </div>
  );

  const budgetDesglose = panelBudget ? (
    <FortnightBudgetDesgloseSection
      scope={period === 'FIRST' ? panelBudget.first : panelBudget.second}
      ownerQuery={budgetOwnerQuery}
      adjust={budgetAdjustTarget}
      periodLabel={
        period === 'FIRST' ? 'primera quincena' : 'segunda quincena'
      }
    />
  ) : null;

  const activeSummary = activeBundle.summary;
  const columnReady =
    !ownerPending && activeSummary != null && loadingPeriod !== period;

  return (
    <div className={MONTHLY_PANEL_CONTENT_GRID_CLASS}>
      <div className={MONTHLY_PANEL_MAIN_COLUMN_CLASS}>
        <div className="space-y-4">
          {columnReady && activeSummary ? (
            <FortnightColumn
              key={`${ownerKey}-${year}-${month}-${period}-${activeBundle.fortnightId}`}
              label={activeBundle.label}
              transactions={activeBundle.transactions}
              summary={activeSummary}
              fortnightId={activeBundle.fortnightId}
              year={year}
              month={month}
              period={period}
              cardDueItems={activeBundle.cardDueItems}
              loanDueItems={activeBundle.loanDueItems}
              wallets={panelWallets}
              summaryFundingRefreshNonce={summaryFundingRefreshNonce}
              preferenceScope={preferenceScope}
              dualColumnLayout={false}
              budgetDesglose={budgetDesglose}
              budgetAdjusted={
                panelBudget
                  ? scopeIsAdjusted(period === 'FIRST' ? panelBudget.first : panelBudget.second)
                  : false
              }
              onPanelRefresh={refreshPanelData}
            />
          ) : failedPeriod === period && loadingPeriod !== period ? (
            columnError
          ) : (
            columnSkeleton
          )}
        </div>
      </div>
      {budgetSidebar}
    </div>
  );
}

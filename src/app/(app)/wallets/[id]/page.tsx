'use client';

import { GlassCard } from '@/components/glass/GlassCard';
import { PageState } from '@/components/glass/PageState';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  startTransition,
  ViewTransition,
} from 'react';
import { useParams, usePathname, useRouter, useSearchParams } from 'next/navigation';
import { toast } from 'sonner';
import {
  ArrowLeftRight,
  Diff,
  Download,
  History,
  Pencil,
  SlidersHorizontal,
  Trash2,
  Upload,
} from 'lucide-react';
import { AuditHistoryOverlay } from '@/components/audit/AuditHistoryOverlay';
import WalletImportDialog from '@/components/wallets/WalletImportDialog';
import WalletBalanceDialog from '@/components/wallets/WalletBalanceDialog';
import WalletTransferDialog from '@/components/wallets/WalletTransferDialog';
import WalletForm from '@/components/WalletForm';
import { useWalletDelete } from '@/components/wallets/use-wallet-delete';
import LinkedLoansCard from '@/components/loans/LinkedLoansCard';
import { CreditCardPlannedPaymentSection } from '@/components/credit-cards/CreditCardPlannedPaymentSection';
import AddTransactionDialog from '@/components/transactions/AddTransactionDialog';
import type {
  AddExpenseFormValues,
  AddIncomeFormValues,
} from '@/schemas/transaction.schema';
import type { WalletFormValues } from '@/schemas/wallet.schema';
import { RevealGroup, RevealItem } from '@/components/motion/reveal';
import { Tabs, TabsContent } from '@/components/motion/tabs';
import { DirectionalTransition } from '@/components/view-transition/DirectionalTransition';
import { WalletCardVtPlaceholder } from '@/components/wallets/WalletCardVtPlaceholder';
import { WalletDetailBodySkeleton } from '@/components/wallets/DetailBodySkeletons';
import { walletCardViewTransitionName } from '@/lib/ui/wallet-card-view-transition';
import {
  hasWalletVtStash,
  seedWalletDetail,
} from '@/lib/ui/wallet-detail-seed';
import {
  takeWarmed,
  walletDetailWarmKey,
  walletMovementsWarmKey,
} from '@/lib/ui/wallet-detail-prefetch';
import { useFinanceContext } from '@/context/finance-context';
import { PAGE_CREATE_ACTION } from '@/lib/ui/page-create-action';
import {
  useRegisterToolbarActions,
  type ToolbarOverflowItem,
} from '@/context/toolbar-actions-context';
import {
  buildOwnerQuery,
  clientFetchFromApi,
  type ClientApiError,
} from '@/lib/api/client-fetch';
import { useRegisterMonthlyPanelRefresh } from '@/components/monthly/monthly-panel-refresh';
import { getCreditCardPaymentPlan, createCreditCardPayment, updateCreditCard } from '@/lib/api/credit-cards';
import { getPaymentMethodOptions, updateWallet } from '@/lib/api/wallets';
import { createWalletIncome } from '@/lib/api/incomes';
import CreditCardPaymentDialog from '@/components/credit-cards/CreditCardPaymentDialog';
import {
  cardChargeErrorMessage,
  type CardBankChargeReasonValue,
} from '@/components/credit-cards/over-debt-reason';
import type { CreditCardPaymentSubmitPayload } from '@/components/credit-cards/CreditCardPaymentDialog';
import { periodObligationPrefillAmount } from '@/lib/finance/card-period-obligation';
import { downloadWalletMovementsCsv } from '@/lib/finance/wallet-movements-csv';
import {
  buildWalletPeriodAnalytics,
  estimateWalletRunwayDays,
} from '@/lib/finance/wallet-period-analytics';
import {
  formatMonthHeading,
  formatMonthInPhrase,
  todayCalendarDate,
} from '@/lib/calendar-dates';
import { cn } from '@/lib/utils';
import { parseWalletProviderIconKey } from '@/lib/wallet-provider-icons';
import type {
  WalletDetail,
  WalletMovementsResponse,
} from '@/types/wallet-movements';
import type { CreditCardPaymentPlanView, PaymentMethodOption } from '@/types/catalog';
import type { PaymentMethodType } from '@/domain/payment-method';
import {
  WalletDetailTabsList,
  WalletPeriodSummary,
  WalletVisualHero,
} from '@/components/wallets/WalletDetailSections';
import { walletErrorMessage } from '@/components/wallets/wallet-error-copy';
import { WalletMovementsFeed } from '@/components/wallets/WalletMovementFeed';
import { WalletPeriodAnalyticsPanels } from '@/components/wallets/WalletPeriodAnalyticsPanels';

const firstDayOfMonth = (year: number, monthIdx: number): string =>
  `${year}-${String(monthIdx + 1).padStart(2, '0')}-01`;

const lastDayOfMonth = (year: number, monthIdx: number): string => {
  const last = new Date(Date.UTC(year, monthIdx + 1, 0)).getUTCDate();
  return `${year}-${String(monthIdx + 1).padStart(2, '0')}-${String(last).padStart(2, '0')}`;
};

const parseYearMonth = (fromDate: string): { year: number; monthIdx: number } => {
  const [y, m] = fromDate.split('-').map(Number);
  return { year: y, monthIdx: m - 1 };
};

const currentMonthRange = (today: string): { from: string; to: string } => {
  const { year, monthIdx } = parseYearMonth(today);
  return {
    from: firstDayOfMonth(year, monthIdx),
    to: lastDayOfMonth(year, monthIdx),
  };
};

type WalletDetailTab = 'resumen' | 'movimientos' | 'compromisos';

const WalletDetailSkeleton = ({ walletId }: { walletId: number }) => (
  <DirectionalTransition>
    <div className="space-y-5">
      <ViewTransition
        name={walletCardViewTransitionName(walletId)}
        share="morph"
        default="none"
      >
        <WalletCardVtPlaceholder walletId={walletId} variant="funding" />
      </ViewTransition>
      <WalletDetailBodySkeleton />
    </div>
  </DirectionalTransition>
);

export default function WalletDetailPage() {
  const params = useParams<{ id: string }>();
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const { context } = useFinanceContext();
  const walletId = Number(params.id);

  const [wallet, setWallet] = useState<WalletDetail | null>(() =>
    seedWalletDetail(walletId, null),
  );
  const [data, setData] = useState<WalletMovementsResponse | null>(null);
  const [heroLoading, setHeroLoading] = useState(
    () => !hasWalletVtStash(walletId) && seedWalletDetail(walletId, null) == null,
  );
  const [walletError, setWalletError] = useState<'error' | 'not-found' | null>(null);
  /** Range (`from..to`) whose movements could not be loaded. */
  const [failedRange, setFailedRange] = useState<string | null>(null);
  const [range, setRange] = useState<{ from: string; to: string }>(() => {
    const qFrom = searchParams.get('from');
    const qTo = searchParams.get('to');
    if (qFrom && qTo) return { from: qFrom, to: qTo };
    return currentMonthRange(todayCalendarDate());
  });
  const [importOpen, setImportOpen] = useState(false);
  const [balanceOpen, setBalanceOpen] = useState(false);
  const [transferOpen, setTransferOpen] = useState(false);
  const [transferWallets, setTransferWallets] = useState<
    { id: number; name: string; type: string; amount: number; active: boolean }[]
  >([]);
  const [editOpen, setEditOpen] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [transactionOpen, setTransactionOpen] = useState(false);
  const [expenseError, setExpenseError] = useState<string | null>(null);
  const [incomeError, setIncomeError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<WalletDetailTab>(() => {
    const tab = searchParams.get('tab');
    return tab === 'movimientos' || tab === 'compromisos' ? tab : 'resumen';
  });
  const [paymentPlanItems, setPaymentPlanItems] = useState<
    CreditCardPaymentPlanView[]
  >([]);
  const [paymentSources, setPaymentSources] = useState<PaymentMethodOption[]>(
    [],
  );
  const [paymentDialogOpen, setPaymentDialogOpen] = useState(false);
  const [paymentFortnightId, setPaymentFortnightId] = useState<
    number | undefined
  >(undefined);
  const [paymentBankChargeReason, setPaymentBankChargeReason] =
    useState<CardBankChargeReasonValue | null>(null);
  const [paymentPrefillAmount, setPaymentPrefillAmount] = useState<
    number | null
  >(null);
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const [paymentSubmitting, setPaymentSubmitting] = useState(false);

  const ownerQueryString = useMemo(() => {
    const q = buildOwnerQuery(context);
    const s = q.toString();
    return s ? `?${s}` : '';
  }, [context]);

  useEffect(() => {
    const next = new URLSearchParams(searchParams.toString());
    if (activeTab === 'resumen') next.delete('tab');
    else next.set('tab', activeTab);
    next.set('from', range.from);
    next.set('to', range.to);
    const currentQs = searchParams.toString();
    const nextQs = next.toString();
    if (nextQs === currentQs) return;
    router.replace(nextQs ? `${pathname}?${nextQs}` : pathname, { scroll: false });
  }, [activeTab, pathname, range.from, range.to, router, searchParams]);

  const canImport = wallet?.type === 'CASH' || wallet?.type === 'DEBIT_CARD';
  const isCreditWallet =
    wallet?.type === 'CREDIT_CARD' || wallet?.type === 'DEPARTMENT_STORE_CARD';

  const loadWallet = useCallback(async (): Promise<WalletDetail | null> => {
    if (context.id === 0) return null;
    if (!Number.isFinite(walletId)) {
      setWalletError('not-found');
      setHeroLoading(false);
      return null;
    }
    try {
      // Keep stashed/seeded hero visible — don't flip back to a full-page skeleton.
      setWalletError(null);
      const warmKey = walletDetailWarmKey(walletId, context);
      const warmed = await takeWarmed<WalletDetail>(warmKey);
      const detail =
        warmed ??
        (await clientFetchFromApi<WalletDetail>(
          `/api/wallets/${walletId}`,
          undefined,
          context,
        ));
      if (detail.type === 'GOAL') {
        // A goal has its own page: keep the skeleton until it opens.
        const qs = searchParams.toString();
        router.replace(`/settings/metas/${walletId}${qs ? `?${qs}` : ''}`);
        return null;
      }
      // Activate share morph for placeholder → real hero (same VT name).
      startTransition(() => {
        setWallet(detail);
        setHeroLoading(false);
      });
      return detail;
    } catch (err) {
      const status = (err as ClientApiError).status;
      setWalletError(status === 404 || status === 400 ? 'not-found' : 'error');
      setHeroLoading(false);
      return null;
    }
  }, [context, walletId, router, searchParams]);

  /** The range on screen: a late answer for another one is dropped. */
  const shownRangeRef = useRef('');
  const rangeKey = `${range.from}..${range.to}`;
  const loadMovements = useCallback(async (options?: { silent?: boolean }) => {
    if (context.id === 0 || !Number.isFinite(walletId)) return;
    shownRangeRef.current = rangeKey;
    try {
      if (!options?.silent) setFailedRange(null);
      const warmKey = walletMovementsWarmKey(
        walletId,
        range.from,
        range.to,
        context,
      );
      const warmed = await takeWarmed<WalletMovementsResponse>(warmKey);
      const movements =
        warmed ??
        (await clientFetchFromApi<WalletMovementsResponse>(
          `/api/wallets/${walletId}/movements?from=${range.from}&to=${range.to}`,
          undefined,
          context,
        ));
      if (shownRangeRef.current !== rangeKey) return;
      setData(movements);
      setFailedRange(null);
    } catch {
      if (shownRangeRef.current !== rangeKey) return;
      if (options?.silent) toast.error('No se pudieron actualizar los movimientos');
      else setFailedRange(rangeKey);
    }
  }, [context, walletId, range.from, range.to, rangeKey]);

  const loadSecondary = useCallback(
    async (detail: WalletDetail) => {
      if (context.id === 0) return;
      try {
        if (
          detail.type === 'CREDIT_CARD' ||
          detail.type === 'DEPARTMENT_STORE_CARD'
        ) {
          const [plan, methods] = await Promise.all([
            getCreditCardPaymentPlan(walletId, context).catch(() => ({
              items: [] as CreditCardPaymentPlanView[],
            })),
            getPaymentMethodOptions(context),
          ]);
          setPaymentPlanItems(plan.items);
          setPaymentSources(methods);
          setTransferWallets([]);
        } else {
          setPaymentPlanItems([]);
          setPaymentSources([]);
          const list = await clientFetchFromApi<
            {
              id: number;
              name: string;
              type: string;
              amount: number | string;
              active: boolean;
            }[]
          >('/api/wallets', undefined, context);
          setTransferWallets(
            list.map((w) => ({
              id: w.id,
              name: w.name,
              type: w.type,
              amount: Number(w.amount) || 0,
              active: w.active,
            })),
          );
        }
      } catch {
        // The hero stays visible, but transfers and payments need these lists.
        toast.error(
          'No se pudo cargar toda la información. Algunas acciones podrían no funcionar.',
        );
      }
    },
    [context, walletId],
  );

  /** Full refresh after mutations (hero + body + secondary). */
  const loadData = useCallback(async (options?: { silent?: boolean }) => {
    const detail = await loadWallet();
    if (!detail) return;
    await Promise.all([loadMovements(options), loadSecondary(detail)]);
  }, [loadWallet, loadMovements, loadSecondary]);
  const refreshInPlace = useCallback(() => loadData({ silent: true }), [loadData]);
  useRegisterMonthlyPanelRefresh(refreshInPlace);

  useEffect(() => {
    if (wallet) return;
    const seeded = seedWalletDetail(walletId, context);
    if (!seeded) return;
    setWallet(seeded);
    setHeroLoading(false);
  }, [context, wallet, walletId]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const [detail] = await Promise.all([
        loadWallet(),
        // Warm movements in parallel; loadMovements no-ops until context ready
        loadMovements(),
      ]);
      if (cancelled || !detail) return;
      void loadSecondary(detail);
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- hero once per wallet/context
  }, [context.id, walletId]);

  useEffect(() => {
    if (!wallet) return;
    void loadMovements();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- range-driven body refresh
  }, [wallet?.id, range.from, range.to, context.id]);

  const handlePrevMonth = useCallback(() => {
    const { year, monthIdx } = parseYearMonth(range.from);
    const prev = new Date(Date.UTC(year, monthIdx - 1, 1));
    const py = prev.getUTCFullYear();
    const pm = prev.getUTCMonth();
    setRange({ from: firstDayOfMonth(py, pm), to: lastDayOfMonth(py, pm) });
  }, [range.from]);

  const handleNextMonth = useCallback(() => {
    const { year, monthIdx } = parseYearMonth(range.from);
    const next = new Date(Date.UTC(year, monthIdx + 1, 1));
    const ny = next.getUTCFullYear();
    const nm = next.getUTCMonth();
    setRange({ from: firstDayOfMonth(ny, nm), to: lastDayOfMonth(ny, nm) });
  }, [range.from]);

  const handleResetToToday = useCallback(() => {
    setRange(currentMonthRange(todayCalendarDate()));
  }, []);

  const isCurrentMonth = useMemo(() => {
    const today = todayCalendarDate();
    return today >= range.from && today <= range.to;
  }, [range.from, range.to]);

  const fundingWalletOptions = useMemo(
    () =>
      paymentSources.filter(
        (w) => w.type === 'CASH' || w.type === 'DEBIT_CARD',
      ),
    [paymentSources],
  );

  const handleCreditPaymentSubmit = useCallback(
    async (data: CreditCardPaymentSubmitPayload) => {
      try {
        setPaymentSubmitting(true);
        setPaymentError(null);
        await createCreditCardPayment(
          walletId,
          {
            ...data,
            create_fortnight_expense: true,
            fortnight_id: paymentFortnightId,
          },
          context,
        );
        // Keep the plan after paying so a covered custom plan stays "pagado".
        toast.success('Pago registrado');
        setPaymentDialogOpen(false);
        setPaymentFortnightId(undefined);
        setPaymentPrefillAmount(null);
        setPaymentBankChargeReason(null);
        await loadData();
      } catch (err) {
        setPaymentError(cardChargeErrorMessage(err, 'Error al registrar el pago'));
      } finally {
        setPaymentSubmitting(false);
      }
    },
    [context, loadData, paymentFortnightId, walletId],
  );

  const handleOpenPlanPayment = useCallback(
    (item: CreditCardPaymentPlanView) => {
      setPaymentFortnightId(item.fortnightId);
      setPaymentPrefillAmount(
        periodObligationPrefillAmount(item.periodObligation),
      );
      setPaymentBankChargeReason(item.overDebtReason ?? null);
      setPaymentDialogOpen(true);
    },
    [],
  );

  const handleCreateExpense = useCallback(
    async (values: AddExpenseFormValues) => {
      setExpenseError(null);
      try {
        await clientFetchFromApi(
          '/api/expenses',
          {
            method: 'POST',
            body: JSON.stringify(values),
          },
          context,
        );
        toast.success('Gasto registrado');
        setTransactionOpen(false);
        await loadData();
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'No se pudo crear el gasto';
        setExpenseError(message);
        throw err;
      }
    },
    [context, loadData],
  );

  const handleCreateIncome = useCallback(
    async (values: AddIncomeFormValues) => {
      setIncomeError(null);
      try {
        await createWalletIncome(
          values.walletId,
          {
            date: values.date,
            amount: values.amount,
            source: values.name,
            category_id: values.categoryId,
          },
          context,
        );
        toast.success('Ingreso registrado');
        setTransactionOpen(false);
        await loadData();
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'No se pudo registrar el ingreso';
        setIncomeError(message);
        throw err;
      }
    },
    [context, loadData],
  );

  const handleExportCsv = useCallback(() => {
    if (!wallet || !data) return;
    try {
      downloadWalletMovementsCsv(wallet, range, data.movements);
      toast.success('CSV descargado');
    } catch {
      toast.error('No se pudo exportar el CSV');
    }
  }, [wallet, data, range]);

  const handleOpenExpense = useCallback(() => {
    setExpenseError(null);
    setIncomeError(null);
    setTransactionOpen(true);
  }, []);

  const handleOpenTransfer = useCallback(() => {
    setTransferOpen(true);
  }, []);

  const handleOpenBalance = useCallback(() => {
    setBalanceOpen(true);
  }, []);

  const handleOpenEdit = useCallback(() => {
    setEditError(null);
    setEditOpen(true);
  }, []);

  const handleOpenImport = useCallback(() => {
    setImportOpen(true);
  }, []);

  const handleEditWallet = useCallback(
    async (formData: WalletFormValues) => {
      if (!wallet) return;
      try {
        setEditError(null);
        if (isCreditWallet) {
          await updateCreditCard(walletId, formData, context);
          toast.success('Tarjeta actualizada');
        } else {
          await updateWallet(walletId, formData, context);
          toast.success('Billetera actualizada');
        }
        setEditOpen(false);
        await loadData();
      } catch (err) {
        setEditError(walletErrorMessage(err, 'No se pudo guardar. Intenta de nuevo.'));
        throw err;
      }
    },
    [context, isCreditWallet, loadData, wallet, walletId],
  );

  const rangeLabel = useMemo(() => {
    const { year, monthIdx } = parseYearMonth(range.from);
    return formatMonthHeading(monthIdx + 1, year);
  }, [range.from]);
  const rangePhrase = useMemo(() => {
    const { year, monthIdx } = parseYearMonth(range.from);
    return formatMonthInPhrase(monthIdx + 1, year);
  }, [range.from]);

  const analytics = useMemo(
    () =>
      buildWalletPeriodAnalytics(data?.movements ?? [], {
        from: range.from,
        to: range.to,
      }),
    [data?.movements, range.from, range.to],
  );

  const runwayDays = useMemo(
    () =>
      wallet
        ? estimateWalletRunwayDays({
            balance: wallet.amount,
            averageDailyOutflow: analytics.averageDailyOutflow,
            elapsedDays: analytics.elapsedDays,
            isCurrentPeriod: isCurrentMonth,
          })
        : null,
    [analytics.averageDailyOutflow, analytics.elapsedDays, isCurrentMonth, wallet],
  );

  const registrarIcon = useMemo(
    () => <Diff className="size-5" data-icon="inline-start" />,
    [],
  );

  const { requestDelete, dialog: deleteDialog } = useWalletDelete(wallet, context);

  const [historyOpen, setHistoryOpen] = useState(false);
  const overflowItems = useMemo((): ToolbarOverflowItem[] => {
    if (!wallet) return [];
    const items: ToolbarOverflowItem[] = [];
    if (canImport) {
      items.push({
        key: 'transfer',
        label: 'Transferir',
        onClick: handleOpenTransfer,
        icon: <ArrowLeftRight data-icon="inline-start" />,
      });
    }
    items.push(
      {
        key: 'adjust',
        label: 'Ajustar',
        onClick: handleOpenBalance,
        icon: <SlidersHorizontal data-icon="inline-start" />,
      },
      {
        key: 'edit',
        label: 'Editar',
        onClick: handleOpenEdit,
        icon: <Pencil data-icon="inline-start" />,
      },
    );
    if (canImport) {
      items.push({
        key: 'import',
        label: 'Importar CSV',
        onClick: handleOpenImport,
        icon: <Upload data-icon="inline-start" />,
      });
    }
    items.push(
      {
        key: 'export',
        label: 'Exportar CSV',
        onClick: handleExportCsv,
        icon: <Download data-icon="inline-start" />,
      },
      {
        key: 'history',
        label: 'Historial',
        onClick: () => setHistoryOpen(true),
        icon: <History data-icon="inline-start" />,
      },
      {
        key: 'delete',
        label: 'Eliminar billetera',
        onClick: requestDelete,
        icon: <Trash2 data-icon="inline-start" />,
        destructive: true,
      },
    );
    return items;
  }, [
    wallet,
    canImport,
    handleExportCsv,
    handleOpenTransfer,
    handleOpenBalance,
    handleOpenEdit,
    handleOpenImport,
    requestDelete,
  ]);

  useRegisterToolbarActions({
    primaryAction:
      wallet && canImport
        ? {
            label: PAGE_CREATE_ACTION.walletMovement.label,
            onClick: handleOpenExpense,
            icon: registrarIcon,
          }
        : null,
    overflow: overflowItems.length > 0 ? { items: overflowItems } : null,
  });

  const stashReady = hasWalletVtStash(walletId);

  if (context.id === 0 || (heroLoading && !wallet && !stashReady)) {
    return <WalletDetailSkeleton walletId={walletId} />;
  }

  if (walletError === 'not-found' || (!wallet && !stashReady) || (walletError && !wallet)) {
    return walletError === 'not-found' ? (
      <PageState
        kind="not-found"
        title="No encontramos esta billetera"
        description="Puede que se haya eliminado o que sea de otra casa."
        action={{ label: 'Ver billeteras', href: `/wallets${ownerQueryString}` }}
      />
    ) : (
      <PageState
        kind="error"
        title="No se pudo cargar la billetera"
        description="Revisa tu conexión e intenta de nuevo."
        onRetry={() => {
          setHeroLoading(true);
          void loadData();
        }}
        action={{ label: 'Ver billeteras', href: `/wallets${ownerQueryString}` }}
      />
    );
  }

  const dataMatchesRange =
    data != null && data.range.from === range.from && data.range.to === range.to;
  const movementsFailed = !dataMatchesRange && failedRange === rangeKey;
  /** The figures on hand belong to the month shown before. */
  const figuresPending = !dataMatchesRange && !movementsFailed;

  return (
    <DirectionalTransition>
    <div className="space-y-5">
      <ViewTransition
        name={walletCardViewTransitionName(walletId)}
        share="morph"
        default="none"
      >
        {wallet ? (
          <WalletVisualHero wallet={wallet} />
        ) : (
          <WalletCardVtPlaceholder walletId={walletId} variant="funding" />
        )}
      </ViewTransition>

      {!wallet || (!data && !movementsFailed) ? (
        <WalletDetailBodySkeleton />
      ) : (
        <Tabs
          value={activeTab}
          onValueChange={(value) => setActiveTab(value as WalletDetailTab)}
          className="space-y-5"
        >
          <WalletPeriodSummary
            rangeLabel={rangeLabel}
            isCurrentMonth={isCurrentMonth}
            currentBalance={wallet.amount}
            totals={movementsFailed || !data ? null : data.totals}
            pending={figuresPending}
            movementCount={data?.movements.length ?? 0}
            averageDailyOutflow={analytics.averageDailyOutflow}
            runwayDays={dataMatchesRange ? runwayDays : null}
            onPrevious={handlePrevMonth}
            onNext={handleNextMonth}
            onResetToToday={handleResetToToday}
          />
          <WalletDetailTabsList
            options={[
              { value: 'resumen', label: 'Resumen' },
              { value: 'movimientos', label: 'Movimientos' },
              { value: 'compromisos', label: 'Compromisos' },
            ]}
          />
          {/* From lg, Resumen stays in the layout and sets the height; the other tabs fill it. */}
          <div
            className={cn(
              'relative min-w-0 transition-opacity',
              figuresPending && 'pointer-events-none opacity-40',
            )}
            aria-busy={figuresPending || undefined}
          >
            {movementsFailed && activeTab !== 'compromisos' ? (
              <GlassCard as="div">
                <PageState
                  kind="error"
                  inCard
                  title={`No se pudieron cargar los movimientos de ${rangePhrase}`}
                  description="Revisa tu conexión e intenta de nuevo."
                  onRetry={() => void loadMovements()}
                />
              </GlassCard>
            ) : null}
            {movementsFailed ? null : (
              <div
                className={cn(
                  activeTab !== 'resumen' &&
                    'invisible max-lg:h-0 max-lg:overflow-hidden',
                )}
              >
                <WalletPeriodAnalyticsPanels
                  analytics={analytics}
                  rangePhrase={rangePhrase}
                  active={activeTab === 'resumen'}
                />
              </div>
            )}

            {movementsFailed || !data ? null : (
              <TabsContent value="movimientos" className="mt-0 lg:absolute lg:inset-0">
                <WalletMovementsFeed
                  movements={data.movements}
                  ownerQueryString={ownerQueryString}
                  canRegister={canImport}
                  onAddTransaction={handleOpenExpense}
                />
              </TabsContent>
            )}

            <TabsContent
              value="compromisos"
              className={cn(
                'mt-0',
                !movementsFailed && 'lg:absolute lg:inset-0 lg:overflow-y-auto',
              )}
            >
              <RevealGroup className="contents">
                <RevealItem className="peer space-y-5 empty:hidden">
                  {isCreditWallet ? (
                    <CreditCardPlannedPaymentSection
                      walletId={walletId}
                      items={paymentPlanItems}
                      onPlanUpdated={loadData}
                      onPayCard={handleOpenPlanPayment}
                    />
                  ) : null}
                  <LinkedLoansCard walletId={walletId} />
                </RevealItem>
                <GlassCard as="div" className="hidden peer-empty:block">
                  <PageState
                    kind="empty"
                    inCard
                    title="Sin compromisos"
                    description="Aquí verás los préstamos ligados a esta billetera."
                  />
                </GlassCard>
              </RevealGroup>
            </TabsContent>
          </div>
        </Tabs>
      )}

      {canImport ? (
        <AddTransactionDialog
          open={transactionOpen}
          onOpenChange={(open) => {
            setTransactionOpen(open);
            if (!open) {
              setExpenseError(null);
              setIncomeError(null);
            }
          }}
          defaultTab="expense"
          expenseDefaults={{ paymentMethodId: walletId, isPaid: true }}
          incomeDefaults={{ walletId }}
          onSaveExpense={handleCreateExpense}
          onSaveIncome={handleCreateIncome}
          expenseError={expenseError}
          incomeError={incomeError}
        />
      ) : null}

      {canImport && (
        <WalletImportDialog
          open={importOpen}
          onOpenChange={setImportOpen}
          walletId={walletId}
          context={context}
          onSuccess={loadData}
        />
      )}

      {wallet ? (
        <>
      <WalletBalanceDialog
        open={balanceOpen}
        onOpenChange={setBalanceOpen}
        walletId={walletId}
        walletName={wallet.name}
        currentAmount={wallet.amount}
        context={context}
        onSuccess={() => loadData()}
        variant={isCreditWallet ? 'credit' : 'funding'}
        creditLimit={wallet.credit_limit}
      />

      {!isCreditWallet ? (
        <WalletTransferDialog
          open={transferOpen}
          onOpenChange={setTransferOpen}
          wallets={transferWallets}
          defaultFromWalletId={wallet.id}
          context={context}
          onSuccess={loadData}
        />
      ) : null}

      {deleteDialog}

      <WalletForm
        open={editOpen}
        onOpenChange={(open) => {
          setEditOpen(open);
          if (!open) setEditError(null);
        }}
        onSave={handleEditWallet}
        mode="edit"
        showAmountField={!isCreditWallet}
        allowedTypes={
          isCreditWallet
            ? ['CREDIT_CARD', 'DEPARTMENT_STORE_CARD']
            : ['CASH', 'DEBIT_CARD']
        }
        defaultValues={{
          name: wallet.name,
          amount: wallet.amount ?? 0,
          credit_limit: wallet.credit_limit ?? null,
          temporary_credit_limit: wallet.temporary_credit_limit ?? null,
          type: wallet.type as PaymentMethodType,
          provider_icon_key: parseWalletProviderIconKey(wallet.provider_icon_key),
          active: wallet.active,
          include_in_liquidity: wallet.include_in_liquidity ?? true,
          cutoff_day: wallet.cutoff_day,
          due_day: wallet.due_day,
          minimum_payment: wallet.minimum_payment ?? null,
          apr_annual: wallet.apr_annual ?? null,
          cat_annual: wallet.cat_annual ?? null,
          goal_amount: wallet.goal_amount ?? null,
          goal_due_date: wallet.goal_due_date ?? null,
          assignee_user_id: wallet.assignee_user_id ?? null,
        }}
        error={editError && editOpen ? editError : null}
      />
        </>
      ) : null}

      {isCreditWallet ? (
        <CreditCardPaymentDialog
          open={paymentDialogOpen}
          onOpenChange={(open) => {
            setPaymentDialogOpen(open);
            if (!open) {
              setPaymentError(null);
              setPaymentFortnightId(undefined);
              setPaymentPrefillAmount(null);
              setPaymentBankChargeReason(null);
            }
          }}
          fundingWalletOptions={fundingWalletOptions}
          prefillAmount={paymentPrefillAmount}
          recordedDebt={wallet?.amount ?? 0}
          initialBankChargeReason={paymentBankChargeReason}
          submitting={paymentSubmitting}
          error={paymentError}
          fortnightId={paymentFortnightId}
          onConfirm={handleCreditPaymentSubmit}
        />
      ) : null}
      {wallet ? (
        <AuditHistoryOverlay
          open={historyOpen}
          onOpenChange={setHistoryOpen}
          entityType="Wallet"
          entityId={wallet.id}
          title={`Historial: ${wallet.name}`}
        />
      ) : null}
    </div>
    </DirectionalTransition>
  );
}

'use client';

import { ErrorBanner } from '@/components/error-banner';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  startTransition,
  ViewTransition,
} from 'react';
import { useParams } from 'next/navigation';
import {
  CheckCircle2,
  Download,
  FileText,
  Pencil,
  ShoppingCart,
  SlidersHorizontal,
  Trash2,
  Upload,
  Wallet,
} from 'lucide-react';
import { useRegisterMonthlyPanelRefresh } from '@/components/monthly/monthly-panel-refresh';
import { toast } from 'sonner';
import ConfirmDeleteDialog from '@/components/ConfirmDeleteDialog';
import WalletForm from '@/components/WalletForm';
import { useWalletDelete } from '@/components/wallets/use-wallet-delete';
import { WalletFormValues } from '@/schemas/wallet.schema';
import { DirectionalTransition } from '@/components/view-transition/DirectionalTransition';
import { WalletCardVtPlaceholder } from '@/components/wallets/WalletCardVtPlaceholder';
import {
  CreditCardCycleSkeleton,
  CreditCardDetailBodySkeleton,
} from '@/components/wallets/DetailBodySkeletons';
import { walletCardViewTransitionName } from '@/lib/ui/wallet-card-view-transition';
import {
  hasWalletVtStash,
  seedCreditCardDetail,
} from '@/lib/ui/wallet-detail-seed';
import {
  creditCardWarmKey,
  creditStatementWarmKey,
  takeWarmed,
} from '@/lib/ui/wallet-detail-prefetch';
import {
  CreditCardCycleSummary,
  CreditCardDetailTabsList,
  CreditCardDuePaymentStrip,
  CreditCardHeroZone,
  CreditCardStatementSummaryCard,
  CreditCardVisualHero,
  CreditCardCycleSpendingBar,
} from '@/components/credit-cards/CreditCardDetailSections';
import { CreditCardCycleLedger } from '@/components/credit-cards/CreditCardCycleLedger';
import { CreditCardCycleWorkspaceShell } from '@/components/credit-cards/CreditCardCycleWorkspaceShell';
import { CreditCardCuotasTab } from '@/components/credit-cards/CreditCardCuotasTab';
import { CreditCardPlannedPaymentSection } from '@/components/credit-cards/CreditCardPlannedPaymentSection';
import CreditCardStatementImportDialog from '@/components/credit-cards/CreditCardStatementImportDialog';
import CreditCardPaymentDialog, {
  type CreditCardPaymentSubmitPayload,
} from '@/components/credit-cards/CreditCardPaymentDialog';
import CreditCardQuickPurchaseDialog from '@/components/credit-cards/CreditCardQuickPurchaseDialog';
import WalletBalanceDialog from '@/components/wallets/WalletBalanceDialog';
import LinkedLoansCard from '@/components/loans/LinkedLoansCard';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { RevealGroup, RevealItem } from '@/components/motion/reveal';
import { Tabs, TabsContent } from '@/components/motion/tabs';
import { useFinanceContext } from '@/context/finance-context';
import { PAGE_CREATE_ACTION } from '@/lib/ui/page-create-action';
import {
  useRegisterToolbarActions,
  type ToolbarOverflowItem,
} from '@/context/toolbar-actions-context';
import { useCreditCardCycleUrlState } from '@/hooks/use-credit-card-cycle-url-state';
import {
  buildOwnerQuery,
  clientFetchFromApi,
} from '@/lib/api/client-fetch';
import {
  createCreditCardPayment,
  downloadCreditCardStatementImportFile,
  getCreditCardPaymentPlan,
  getCreditCardStatement,
  listCreditCardStatementImports,
  rollbackCreditCardStatementImport,
  updateCreditCard,
} from '@/lib/api/credit-cards';
import { clearFortnightCardPaymentPlan } from '@/lib/api/card-payment-plans';
import { getPaymentMethodOptions } from '@/lib/api/wallets';
import type { CreditCardExternalPaymentSubmitPayload } from '@/components/credit-cards/CreditCardExternalPaymentDialog';
import {
  cardChargeErrorMessage,
  type CardBankChargeReasonValue,
} from '@/components/credit-cards/over-debt-reason';
import { CreditCardExternalPaymentDialog } from '@/components/credit-cards/CreditCardExternalPaymentDialog';
import { downloadCreditCardStatementCsv } from '@/lib/finance/credit-card-statement-csv';
import { downloadCreditCardStatementPdf } from '@/lib/finance/credit-card-statement-pdf';
import { statementUndoDescription } from '@/lib/finance/statement-import-undo';
import { periodObligationPrefillAmount } from '@/lib/finance/card-period-obligation';
import type { CreditCardCycleTab } from '@/lib/finance/credit-card-cycle-types';
import {
  type PaymentMethodType,
  isCreditOrStoreCardWalletType,
} from '@/domain/payment-method';
import {
  addCalendarDays,
  parseCalendarDate,
  todayCalendarDate,
} from '@/lib/calendar-dates';
import { formatCurrency, formatDate } from '@/lib/utils';
import type {
  CategoryOption,
  CreditCardListItem,
  CreditCardPaymentPlanView,
  CreditCardStatementImportListItem,
  CreditCardStatementResponse,
  PaymentMethodOption,
} from '@/types/catalog';

const shiftDateByDays = (dateStr: string, days: number): string =>
  addCalendarDays(dateStr.slice(0, 10), days);

const formatCycleRange = (start: string, end: string) =>
  `${formatDate(start)} – ${formatDate(end)}`;

const CreditCardDetailSkeleton = ({ cardId }: { cardId: number }) => (
  <DirectionalTransition>
    <div className="space-y-0">
      <div className="relative -mx-4 space-y-4 px-4 pb-4 sm:-mx-0">
        <ViewTransition
          name={walletCardViewTransitionName(cardId)}
          share="morph"
          default="none"
        >
          <WalletCardVtPlaceholder walletId={cardId} variant="credit" />
        </ViewTransition>
        <CreditCardDetailBodySkeleton />
      </div>
    </div>
  </DirectionalTransition>
);

const TabContentSkeleton = () => (
  <div className="space-y-3 py-1">
    <Skeleton className="h-32 w-full rounded-2xl" />
    <Skeleton className="h-24 w-full rounded-2xl" />
  </div>
);

export default function CreditCardDetailPage() {
  const params = useParams<{ id: string }>();
  const { context } = useFinanceContext();
  const creditCardId = Number(params.id);
  const today = todayCalendarDate();
  const { asOf: asOfDate, tab, setAsOf: setAsOfDate, setTab } =
    useCreditCardCycleUrlState({ defaultAsOf: today });

  const [card, setCard] = useState<CreditCardListItem | null>(() =>
    seedCreditCardDetail(creditCardId, null),
  );
  const [statement, setStatement] =
    useState<CreditCardStatementResponse | null>(null);
  const [paymentSources, setPaymentSources] = useState<PaymentMethodOption[]>(
    [],
  );
  const [categoryOptions, setCategoryOptions] = useState<CategoryOption[]>([]);
  const [loading, setLoading] = useState(
    () =>
      !hasWalletVtStash(creditCardId) &&
      seedCreditCardDetail(creditCardId, null) == null,
  );
  const [cycleLoading, setCycleLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [paymentDialogOpen, setPaymentDialogOpen] = useState(false);
  const [externalPaymentDialogOpen, setExternalPaymentDialogOpen] =
    useState(false);
  const [purchaseDialogOpen, setPurchaseDialogOpen] = useState(false);
  const [installmentPlanDialogOpen, setInstallmentPlanDialogOpen] =
    useState(false);
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const [paymentSubmitting, setPaymentSubmitting] = useState(false);
  const [balanceDialogOpen, setBalanceDialogOpen] = useState(false);
  /** After adjusting debt to corte, Compra defaults “Ya está en el saldo” ON. */
  const [debtAdjustedThisSession, setDebtAdjustedThisSession] = useState(false);
  const [statementImports, setStatementImports] = useState<
    CreditCardStatementImportListItem[]
  >([]);
  const [mpImportDialogOpen, setMpImportDialogOpen] = useState(false);
  const [rollbackImportId, setRollbackImportId] = useState<number | null>(null);
  const [editCardDialogOpen, setEditCardDialogOpen] = useState(false);
  const [editCardFormError, setEditCardFormError] = useState<string | null>(null);
  const [paymentPlanItems, setPaymentPlanItems] = useState<
    CreditCardPaymentPlanView[]
  >([]);
  const [captureFortnightId, setCaptureFortnightId] = useState<number | null>(
    null,
  );
  const [paymentFortnightId, setPaymentFortnightId] = useState<
    number | undefined
  >(undefined);
  const [paymentPrefillAmount, setPaymentPrefillAmount] = useState<
    number | null
  >(null);
  const [paymentBankChargeReason, setPaymentBankChargeReason] =
    useState<CardBankChargeReasonValue | null>(null);

  const cardRef = useRef(card);
  cardRef.current = card;

  const ownerQueryString = useMemo(() => {
    const q = buildOwnerQuery(context);
    const s = q.toString();
    return s ? `?${s}` : '';
  }, [context]);

  const fundingWalletOptions = useMemo(
    () =>
      paymentSources.filter(
        (wallet) => wallet.type === 'CASH' || wallet.type === 'DEBIT_CARD',
      ),
    [paymentSources],
  );

  useEffect(() => {
    if (card) return;
    const seeded = seedCreditCardDetail(creditCardId, context);
    if (!seeded) return;
    setCard(seeded);
    setLoading(false);
  }, [card, context, creditCardId]);

  const loadData = useCallback(
    async (options?: { cycleOnly?: boolean }) => {
      if (context.id === 0) {
        return;
      }

      if (!Number.isFinite(creditCardId)) {
        setError('Tarjeta inválida');
        setLoading(false);
        return;
      }

      const cycleOnly = options?.cycleOnly ?? false;
      const hasHero = cardRef.current != null;

      try {
        if (cycleOnly) {
          setCycleLoading(true);
        } else if (!hasHero) {
          setLoading(true);
        }
        setError(null);

        const statementWarm = creditStatementWarmKey(
          creditCardId,
          context,
          asOfDate,
        );
        const statementPromise = (async () => {
          const warmed =
            await takeWarmed<CreditCardStatementResponse>(statementWarm);
          return (
            warmed ??
            (await getCreditCardStatement(creditCardId, context, asOfDate))
          );
        })();

        if (cycleOnly && hasHero) {
          const statementData = await statementPromise;
          setStatement(statementData);
          return;
        }

        // Hero-first: unblock on card (or keep seed), then fill statement.
        const cardWarm = creditCardWarmKey(creditCardId, context);
        const cardPromise = (async () => {
          const warmed = await takeWarmed<CreditCardListItem>(cardWarm);
          return (
            warmed ??
            (await clientFetchFromApi<CreditCardListItem>(
              `/api/credit-cards/${creditCardId}`,
              undefined,
              context,
            ))
          );
        })();

        void cardPromise.then((cardData) => {
          startTransition(() => {
            setCard(cardData);
            setLoading(false);
          });
        });

        const [cardData, statementData] = await Promise.all([
          cardPromise,
          statementPromise,
        ]);

        startTransition(() => {
          setCard(cardData);
          setStatement(statementData);
          setLoading(false);
        });

        try {
          const [paymentMethodsData, categoriesData, planData, importsData] =
            await Promise.all([
              getPaymentMethodOptions(context),
              clientFetchFromApi<CategoryOption[]>(
                '/api/categories',
                undefined,
                context,
              ),
              getCreditCardPaymentPlan(creditCardId, context).catch(() => ({
                items: [],
              })),
              listCreditCardStatementImports(creditCardId, context).catch(
                () => [] as CreditCardStatementImportListItem[],
              ),
            ]);

          setPaymentSources(paymentMethodsData);
          setCategoryOptions(categoriesData);
          setStatementImports(importsData);
          setPaymentPlanItems(planData.items);
        } catch {
          // The hero stays visible, but Pagar and imports need these lists.
          toast.error(
            'No se pudo cargar toda la información. Algunas acciones podrían no funcionar.',
          );
        }
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : 'Error al cargar el estado de cuenta',
        );
        setLoading(false);
      } finally {
        setCycleLoading(false);
      }
    },
    [asOfDate, context, creditCardId],
  );
  useRegisterMonthlyPanelRefresh(loadData);

  useEffect(() => {
    if (card && statement) {
      void loadData({ cycleOnly: true });
      return;
    }
    void loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- initial load vs cycle refetch
  }, [asOfDate, context.id, creditCardId]);

  const handlePaymentSubmit = async (data: CreditCardPaymentSubmitPayload) => {
    const activeFortnightId = paymentFortnightId ?? data.fortnight_id;
    try {
      setPaymentSubmitting(true);
      setPaymentError(null);

      await createCreditCardPayment(
        creditCardId,
        {
          mode: 'wallet',
          ...data,
          create_fortnight_expense: true,
          fortnight_id: activeFortnightId,
        },
        context,
      );

      // Keep the plan after paying so a covered custom plan stays "pagado".
      toast.success('Pago registrado');
      setPaymentDialogOpen(false);
      setPaymentFortnightId(undefined);
      setPaymentPrefillAmount(null);
      await loadData();
    } catch (err) {
      setPaymentError(cardChargeErrorMessage(err, 'Error al registrar el pago'));
    } finally {
      setPaymentSubmitting(false);
    }
  };

  const handleExternalPaymentSubmit = async (
    data: CreditCardExternalPaymentSubmitPayload,
  ) => {
    try {
      setPaymentSubmitting(true);
      setPaymentError(null);

      await createCreditCardPayment(creditCardId, data, context);

      toast.success('Pago histórico registrado');
      setExternalPaymentDialogOpen(false);
      await loadData();
    } catch (err) {
      setPaymentError(
        cardChargeErrorMessage(err, 'Error al registrar el pago histórico'),
      );
    } finally {
      setPaymentSubmitting(false);
    }
  };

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

  const isCurrentCycle = useMemo(() => {
    if (!statement) return true;
    return (
      today >= statement.current_cycle_start &&
      today <= statement.current_cycle_end
    );
  }, [statement, today]);

  const handlePreviousCycle = useCallback(() => {
    if (!statement) return;
    setAsOfDate(shiftDateByDays(statement.statement_start, -1));
  }, [setAsOfDate, statement]);

  const handleNextCycle = useCallback(() => {
    if (!statement) return;
    setAsOfDate(shiftDateByDays(statement.current_cycle_end, 1));
  }, [setAsOfDate, statement]);

  const handleResetToToday = useCallback(() => {
    setAsOfDate(today);
  }, [setAsOfDate, today]);

  const handleTabChange = useCallback(
    (value: string) => {
      setTab(value as CreditCardCycleTab);
    },
    [setTab],
  );

  const handleExportCsv = useCallback(() => {
    if (!card || !statement) return;
    try {
      downloadCreditCardStatementCsv(card.name, statement);
      toast.success('CSV descargado');
    } catch {
      toast.error('No se pudo exportar el CSV');
    }
  }, [card, statement]);

  const handleExportPdf = useCallback(() => {
    if (!card || !statement) return;
    try {
      downloadCreditCardStatementPdf(card.name, statement);
      toast.success('PDF descargado');
    } catch {
      toast.error('No se pudo exportar el PDF');
    }
  }, [card, statement]);

  const handleDownloadStatementImport = useCallback(
    async (importId: number) => {
      try {
        await downloadCreditCardStatementImportFile(
          creditCardId,
          importId,
          context,
        );
        toast.success('PDF descargado');
      } catch (err) {
        toast.error(
          err instanceof Error ? err.message : 'No se pudo descargar el archivo',
        );
      }
    },
    [context, creditCardId],
  );

  const rollbackImportSummary = useMemo(() => {
    if (rollbackImportId == null) return null;
    return statementImports.find((r) => r.id === rollbackImportId) ?? null;
  }, [rollbackImportId, statementImports]);

  const handleConfirmRollbackImport = useCallback(async () => {
    if (rollbackImportId == null) return;
    try {
      const res = await rollbackCreditCardStatementImport(
        creditCardId,
        rollbackImportId,
        context,
      );
      toast.success(
        res.expenses_removed > 0
          ? `Importación revertida: ${res.expenses_removed} gasto(s) eliminado(s).`
          : 'Importación eliminada.',
      );
      setRollbackImportId(null);
      await loadData();
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'No se pudo revertir la importación',
      );
      throw err;
    }
  }, [context, creditCardId, loadData, rollbackImportId]);

  const handleEditCard = useCallback(
    async (data: WalletFormValues) => {
      try {
        setEditCardFormError(null);
        await updateCreditCard(creditCardId, data, context);
        toast.success('Tarjeta actualizada');
        await loadData();
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Error al actualizar la tarjeta';
        setEditCardFormError(message);
        throw err;
      }
    },
    [context, creditCardId, loadData],
  );

  const handleOpenEditCardDialog = useCallback(() => {
    setEditCardFormError(null);
    setEditCardDialogOpen(true);
  }, []);

  const handleOpenPurchase = useCallback(() => {
    setPurchaseDialogOpen(true);
  }, []);

  const handleOpenPayment = useCallback(() => {
    const current =
      paymentPlanItems.find((item) => item.isCurrentFortnight) ?? null;
    setPaymentPrefillAmount(
      periodObligationPrefillAmount(
        current?.periodObligation ?? statement?.period_obligation,
      ),
    );
    setPaymentBankChargeReason(current?.overDebtReason ?? null);
    setPaymentDialogOpen(true);
  }, [paymentPlanItems, statement?.period_obligation]);

  const handleOpenImport = useCallback(() => {
    setMpImportDialogOpen(true);
  }, []);

  const handleOpenBalance = useCallback(() => {
    setBalanceDialogOpen(true);
  }, []);

  const handleOpenExternalPayment = useCallback(() => {
    const current =
      paymentPlanItems.find((item) => item.isCurrentFortnight) ?? null;
    setPaymentPrefillAmount(
      periodObligationPrefillAmount(statement?.period_obligation),
    );
    setPaymentBankChargeReason(current?.overDebtReason ?? null);
    setExternalPaymentDialogOpen(true);
  }, [paymentPlanItems, statement?.period_obligation]);

  const daysUntilDue = useMemo(() => {
    if (!statement) return 0;
    const due = parseCalendarDate(statement.statement_due_date.slice(0, 10));
    const todayDate = parseCalendarDate(today);
    return Math.round((due.getTime() - todayDate.getTime()) / (1000 * 60 * 60 * 24));
  }, [statement, today]);

  const utilizationPct = useMemo((): number | null => {
    const limit =
      statement?.credit_limit ??
      card?.temporary_credit_limit ??
      card?.credit_limit ??
      null;
    if (limit == null || limit === 0) return null;
    const outstanding = statement?.outstanding_balance ?? card?.amount ?? 0;
    return Math.min(100, Math.round((outstanding / limit) * 100));
  }, [card, statement]);

  const statementDuePlan = useMemo(() => {
    if (!statement) return null;
    const due = statement.statement_due_date.slice(0, 10);
    return (
      paymentPlanItems.find((item) => item.statementDueDate.slice(0, 10) === due) ??
      null
    );
  }, [paymentPlanItems, statement]);

  const handleRequestedCaptureHandled = useCallback(() => {
    setCaptureFortnightId(null);
  }, []);

  const handleClearCorteDeclaration = useCallback(async () => {
    if (!statementDuePlan) return;
    try {
      await clearFortnightCardPaymentPlan(
        statementDuePlan.fortnightId,
        creditCardId,
        context,
      );
      toast.success('Se quitó la declaración');
      await loadData();
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'No se pudo quitar la declaración',
      );
    }
  }, [statementDuePlan, creditCardId, context, loadData]);

  const cycleRangeLabel = statement
    ? formatCycleRange(statement.current_cycle_start, statement.current_cycle_end)
    : '';

  const compraIcon = useMemo(
    () => <ShoppingCart className="size-5" data-icon="inline-start" />,
    [],
  );

  const { requestDelete, dialog: deleteDialog } = useWalletDelete(card, context);

  const overflowItems = useMemo((): ToolbarOverflowItem[] => {
    if (!card) return [];
    return [
      {
        key: 'pay',
        label: 'Pagar',
        onClick: handleOpenPayment,
        icon: <Wallet data-icon="inline-start" />,
      },
      {
        key: 'external',
        label: 'Ya pagado',
        onClick: handleOpenExternalPayment,
        icon: <CheckCircle2 data-icon="inline-start" />,
      },
      {
        key: 'import',
        label: 'Estado de cuenta',
        onClick: handleOpenImport,
        icon: <Upload data-icon="inline-start" />,
      },
      {
        key: 'adjust',
        label: 'Ajustar',
        onClick: handleOpenBalance,
        icon: <SlidersHorizontal data-icon="inline-start" />,
      },
      {
        key: 'edit',
        label: 'Editar tarjeta',
        onClick: handleOpenEditCardDialog,
        icon: <Pencil data-icon="inline-start" />,
      },
      {
        key: 'export-csv',
        label: 'Exportar CSV',
        onClick: handleExportCsv,
        icon: <Download data-icon="inline-start" />,
      },
      {
        key: 'export-pdf',
        label: 'Exportar PDF',
        onClick: handleExportPdf,
        icon: <FileText data-icon="inline-start" />,
      },
      {
        key: 'delete',
        label: 'Eliminar tarjeta',
        onClick: requestDelete,
        icon: <Trash2 data-icon="inline-start" />,
        destructive: true,
      },
    ];
  }, [
    card,
    handleExportCsv,
    handleExportPdf,
    handleOpenEditCardDialog,
    handleOpenPayment,
    handleOpenExternalPayment,
    handleOpenImport,
    handleOpenBalance,
    requestDelete,
  ]);

  useRegisterToolbarActions({
    primaryAction: card
      ? {
          label: PAGE_CREATE_ACTION.cardPurchase.label,
          onClick: handleOpenPurchase,
          icon: compraIcon,
        }
      : null,
    overflow: overflowItems.length > 0 ? { items: overflowItems } : null,
  });

  if (
    context.id === 0 ||
    (loading && !card && !hasWalletVtStash(creditCardId))
  ) {
    return <CreditCardDetailSkeleton cardId={creditCardId} />;
  }

  if ((error && !card) || (!card && !hasWalletVtStash(creditCardId))) {
    return (
      <ErrorBanner>{error ?? 'No se pudo cargar la tarjeta'}</ErrorBanner>
    );
  }

  const statementReady = statement != null;

  return (
    <DirectionalTransition>
    <div className="relative">
      <Tabs value={tab} onValueChange={handleTabChange} className="gap-4">
      <CreditCardHeroZone>
        <ViewTransition
          name={walletCardViewTransitionName(creditCardId)}
          share="morph"
          default="none"
        >
          {card ? (
            <CreditCardVisualHero
              card={card}
              statement={statement}
              utilizationPct={utilizationPct}
              isCurrentCycle={isCurrentCycle}
            />
          ) : (
            <WalletCardVtPlaceholder
              walletId={creditCardId}
              variant="credit"
            />
          )}
        </ViewTransition>
        {statementReady ? (
          <>
            <CreditCardDuePaymentStrip
              statement={statement}
              daysUntilDue={daysUntilDue}
              onCapture={
                statement.period_obligation?.confidence === 'missing' &&
                statementDuePlan
                  ? () => setCaptureFortnightId(statementDuePlan.fortnightId)
                  : undefined
              }
              onClearDeclaration={
                statement.declared_zero && statementDuePlan
                  ? () => {
                      void handleClearCorteDeclaration();
                    }
                  : undefined
              }
            />

            {isCurrentCycle ? (
              <CreditCardCycleSpendingBar
                items={statement.current_cycle_purchase_items}
                total={statement.current_cycle_purchases}
              />
            ) : (
              <p className="rounded-2xl border border-border/50 bg-muted/15 px-4 py-2 text-center text-xs text-muted-foreground">
                Viendo ciclo {cycleRangeLabel} —{' '}
                <span className="font-sans font-semibold tabular-nums text-foreground">
                  {formatCurrency(statement.current_cycle_purchases)}
                </span>{' '}
                en compras. El desglose por categoría corresponde al ciclo
                seleccionado abajo.
              </p>
            )}

            <CreditCardCycleSummary
              statement={statement}
              isCurrentCycle={isCurrentCycle}
              onPreviousCycle={handlePreviousCycle}
              onNextCycle={handleNextCycle}
              onResetToToday={handleResetToToday}
              formatCycleRange={formatCycleRange}
            />
          </>
        ) : (
          <CreditCardCycleSkeleton />
        )}

        <CreditCardDetailTabsList
          options={[
            { value: 'movimientos', label: 'Movimientos' },
            {
              value: 'cuotas',
              label: (
                <>
                  Cuotas
                  {statementReady &&
                  statement.installment_active_purchases.length > 0 ? (
                    <Badge
                      variant="secondary"
                      className="pointer-events-none ml-1 hidden h-4 min-w-4 shrink-0 justify-center rounded-full border-0 px-1 text-caption font-sans font-semibold tabular-nums shadow-none group-data-[state=active]:bg-primary-foreground/20 group-data-[state=active]:text-primary-foreground sm:inline-flex sm:h-5 sm:min-w-5 sm:px-1.5 sm:text-caption"
                      aria-hidden
                    >
                      {statement.installment_active_purchases.length}
                    </Badge>
                  ) : null}
                </>
              ),
            },
          ]}
        />
      </CreditCardHeroZone>

        <CreditCardCycleWorkspaceShell>
          <TabsContent value="movimientos" className="mt-0 space-y-4">
            {!statementReady || cycleLoading ? (
              <TabContentSkeleton />
            ) : (
              <RevealGroup className="space-y-4">
                <CreditCardCycleLedger
                  cycleStart={statement.current_cycle_start}
                  cycleEnd={statement.current_cycle_end}
                  statementEnd={statement.statement_end}
                  cyclePurchases={statement.current_cycle_purchase_items}
                  payments={statement.payment_history}
                  imports={statementImports}
                  ownerQueryString={ownerQueryString}
                  onRegisterPurchase={() => setPurchaseDialogOpen(true)}
                  onGoToCuotas={() => setTab('cuotas')}
                />

                <RevealItem index={1} className="empty:hidden">
                  <CreditCardPlannedPaymentSection
                    walletId={creditCardId}
                    items={paymentPlanItems}
                    onPlanUpdated={loadData}
                    onPayCard={handleOpenPlanPayment}
                    requestedCaptureFortnightId={captureFortnightId}
                    onRequestedCaptureHandled={handleRequestedCaptureHandled}
                  />
                </RevealItem>

                <RevealItem index={2}>
                  <CreditCardStatementSummaryCard
                    statement={statement}
                    daysUntilDue={daysUntilDue}
                    collapsible
                  />
                </RevealItem>

                <RevealItem index={3} className="empty:hidden">
                  <LinkedLoansCard walletId={creditCardId} />
                </RevealItem>
              </RevealGroup>
            )}
          </TabsContent>

          <TabsContent value="cuotas" className="mt-0">
            {!statementReady || !card ? (
              <TabContentSkeleton />
            ) : (
              <CreditCardCuotasTab
                creditCardId={creditCardId}
                context={context}
                defaultDueDay={card.due_day}
                purchases={statement.installment_active_purchases}
                paymentHistory={statement.payment_history}
                statementEnd={statement.statement_end}
                ownerQueryString={ownerQueryString}
                onChanged={() => loadData({ cycleOnly: true })}
                createPlanDialogOpen={installmentPlanDialogOpen}
                onCreatePlanDialogOpenChange={setInstallmentPlanDialogOpen}
                cycleLoading={cycleLoading}
              />
            )}
          </TabsContent>
        </CreditCardCycleWorkspaceShell>
      </Tabs>

      {statementReady && card ? (
        <>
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
        recordedDebt={statement.outstanding_balance}
        initialBankChargeReason={paymentBankChargeReason}
        submitting={paymentSubmitting}
        error={paymentError}
        fortnightId={paymentFortnightId}
        onConfirm={handlePaymentSubmit}
      />

      <CreditCardExternalPaymentDialog
        open={externalPaymentDialogOpen}
        onOpenChange={(open) => {
          setExternalPaymentDialogOpen(open);
          if (!open) {
            setPaymentError(null);
            setPaymentBankChargeReason(null);
          }
        }}
        prefillAmount={paymentPrefillAmount}
        recordedDebt={statement.outstanding_balance}
        initialBankChargeReason={paymentBankChargeReason}
        submitting={paymentSubmitting}
        error={paymentError}
        onConfirm={handleExternalPaymentSubmit}
      />

      <CreditCardQuickPurchaseDialog
        open={purchaseDialogOpen}
        onOpenChange={setPurchaseDialogOpen}
        creditCardId={creditCardId}
        context={context}
        onSuccess={loadData}
        availableCredit={statement.available_credit}
        creditLimit={statement.credit_limit}
        defaultAlreadyInCardBalance={debtAdjustedThisSession}
      />

      <WalletBalanceDialog
        open={balanceDialogOpen}
        onOpenChange={setBalanceDialogOpen}
        walletId={creditCardId}
        walletName={card.name}
        currentAmount={statement.outstanding_balance}
        context={context}
        onSuccess={() => {
          setDebtAdjustedThisSession(true);
          void loadData();
        }}
        variant="credit"
        creditLimit={statement.credit_limit}
      />

      <CreditCardStatementImportDialog
        open={mpImportDialogOpen}
        onOpenChange={setMpImportDialogOpen}
        creditCardId={creditCardId}
        context={context}
        categoryOptions={categoryOptions}
        statementImports={statementImports}
        walletProviderIconKey={card.provider_icon_key ?? null}
        walletName={card.name}
        onSuccess={loadData}
        onDownloadImport={handleDownloadStatementImport}
        onRollbackClick={(id) => setRollbackImportId(id)}
      />

      <ConfirmDeleteDialog
        open={rollbackImportId !== null}
        onOpenChange={(open) => {
          if (!open) setRollbackImportId(null);
        }}
        onConfirm={handleConfirmRollbackImport}
        title="Revertir importación"
        confirmLabel="Revertir"
        loadingLabel="Revirtiendo…"
        description={statementUndoDescription(
          rollbackImportId ?? statementImports[0]?.id ?? 0,
          statementImports,
        )}
        itemName={
          rollbackImportSummary
            ? rollbackImportSummary.period_start &&
              rollbackImportSummary.period_end
              ? `${formatDate(rollbackImportSummary.period_start.slice(0, 10))} – ${formatDate(rollbackImportSummary.period_end.slice(0, 10))}`
              : rollbackImportSummary.file_name ?? `Importación #${rollbackImportSummary.id}`
            : undefined
        }
      />

      {deleteDialog}

      <WalletForm
        open={editCardDialogOpen}
        onOpenChange={(open) => {
          setEditCardDialogOpen(open);
          if (!open) setEditCardFormError(null);
        }}
        onSave={handleEditCard}
        mode="edit"
        showAmountField={!isCreditOrStoreCardWalletType(card.type)}
        allowedTypes={['CREDIT_CARD', 'DEPARTMENT_STORE_CARD']}
        defaultValues={{
          name: card.name,
          amount: card.amount ?? 0,
          credit_limit: card.credit_limit ?? null,
          temporary_credit_limit: card.temporary_credit_limit ?? null,
          type: card.type as PaymentMethodType,
          provider_icon_key: card.provider_icon_key ?? null,
          active: card.active,
          include_in_liquidity: card.include_in_liquidity ?? true,
          cutoff_day: card.cutoff_day,
          due_day: card.due_day,
          minimum_payment: card.minimum_payment ?? null,
          apr_annual: card.apr_annual ?? null,
          cat_annual: card.cat_annual ?? null,
          goal_amount: null,
          goal_due_date: null,
          assignee_user_id: card.assignee_user_id ?? null,
        }}
        error={
          editCardFormError && editCardDialogOpen ? editCardFormError : null
        }
      />
        </>
      ) : null}
    </div>
    </DirectionalTransition>
  );
};

'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { CalendarRange, Layers, Plus } from 'lucide-react';
import { toast } from 'sonner';
import ConfirmDeleteDialog from '@/components/ConfirmDeleteDialog';
import { CreditCardInstallmentPlansSection } from '@/components/credit-cards/CreditCardInstallmentPlansSection';
import { CreditCardPaymentsChart } from '@/components/credit-cards/CreditCardPaymentsChart';
import { CreditCardSettledSection } from '@/components/credit-cards/CreditCardSettledSection';
import { CreditCardScheduledPaymentDialog } from '@/components/credit-cards/CreditCardScheduledPaymentDialog';
import { GlassCard } from '@/components/glass/GlassCard';
import { KpiTile } from '@/components/glass/KpiTile';
import { PageState } from '@/components/glass/PageState';
import { PanelCardSkeleton } from '@/components/loading/page-skeletons';
import { RevealGroup, RevealItem } from '@/components/motion/reveal';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  deleteCreditCardScheduledPayment,
  listCreditCardInstallmentPlans,
  listCreditCardScheduledPayments,
  listSettledCardInstallments,
  settleCardInstallments,
  undoSettleCardInstallments,
} from '@/lib/api/credit-cards';
import { todayCalendarDate } from '@/lib/calendar-dates';
import {
  sumUpcomingMsi,
  type PaidCardStatement,
} from '@/lib/finance/credit-card-upcoming-payments-chart';
import type { FinanceContextType } from '@/types/finance-context';
import type {
  CreditCardInstallmentPlanItem,
  CreditCardPaymentListItem,
  CreditCardScheduledPaymentItem,
  CreditCardStatementPurchaseItem,
  SettledInstallmentItem,
} from '@/types/catalog';
import { formatCurrency, formatDate } from '@/lib/utils';

type CreditCardCuotasTabProps = {
  creditCardId: number;
  context: FinanceContextType;
  defaultDueDay?: number | null;
  purchases: CreditCardStatementPurchaseItem[];
  paymentHistory: CreditCardPaymentListItem[];
  cutoffDay: number;
  dueDay: number;
  paidStatement?: PaidCardStatement | null;
  ownerQueryString: string;
  onChanged?: () => void | Promise<void>;
  cycleLoading?: boolean;
};

export const CreditCardCuotasTab = ({
  creditCardId,
  context,
  defaultDueDay,
  purchases,
  paymentHistory,
  cutoffDay,
  dueDay,
  paidStatement,
  ownerQueryString,
  onChanged,
  cycleLoading = false,
}: CreditCardCuotasTabProps) => {
  const [plans, setPlans] = useState<CreditCardInstallmentPlanItem[]>([]);
  const [scheduledPayments, setScheduledPayments] = useState<
    CreditCardScheduledPaymentItem[]
  >([]);
  const [commitments, setCommitments] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [planCreateOpen, setPlanCreateOpen] = useState(false);
  const [scheduledDialogOpen, setScheduledDialogOpen] = useState(false);
  const [editingScheduled, setEditingScheduled] =
    useState<CreditCardScheduledPaymentItem | null>(null);
  const [deletingScheduled, setDeletingScheduled] =
    useState<CreditCardScheduledPaymentItem | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [settling, setSettling] = useState<{
    kind: 'purchase' | 'plan';
    id: number;
    name: string;
  } | null>(null);
  const [settleError, setSettleError] = useState<string | null>(null);
  const [settledItems, setSettledItems] = useState<SettledInstallmentItem[]>([]);
  const [undoing, setUndoing] = useState<SettledInstallmentItem | null>(null);
  const [undoError, setUndoError] = useState<string | null>(null);

  const msiExposure = useMemo(
    () =>
      sumUpcomingMsi({
        installmentActivePurchases: purchases,
        cutoffDay,
        dueDay,
        paidStatement,
        scheduledPayments,
        installmentPlans: plans,
        fromMonthKey: todayCalendarDate().slice(0, 7),
      }),
    [purchases, cutoffDay, dueDay, paidStatement, scheduledPayments, plans],
  );
  const plansExposure = useMemo(
    () => plans.reduce((sum, item) => sum + item.remainingBalance, 0),
    [plans],
  );

  const loadCommitments = useCallback(async () => {
    if (context.id === 0) return;
    await Promise.all([
      listCreditCardInstallmentPlans(creditCardId, context),
      listCreditCardScheduledPayments(creditCardId, context),
      listSettledCardInstallments(creditCardId, context),
    ]).then(
      ([plansResponse, scheduledResponse, settledResponse]) => {
        setPlans(plansResponse.items);
        setScheduledPayments(scheduledResponse.items);
        setSettledItems(settledResponse.items);
        setCommitments('ready');
      },
      () => setCommitments('failed'),
    );
  }, [context, creditCardId]);

  useEffect(() => {
    void loadCommitments();
  }, [loadCommitments]);

  const handleRetry = () => {
    setCommitments('loading');
    void loadCommitments();
  };

  const handleChanged = async () => {
    await loadCommitments();
    await onChanged?.();
  };

  const handleEditScheduled = (item: CreditCardScheduledPaymentItem) => {
    setEditingScheduled(item);
    setScheduledDialogOpen(true);
  };

  const handleConfirmDeleteScheduled = async () => {
    if (!deletingScheduled) return;
    setDeleteError(null);
    try {
      await deleteCreditCardScheduledPayment(creditCardId, deletingScheduled.id, context);
    } catch {
      setDeleteError('No se pudo eliminar la cuota. Intenta de nuevo.');
      return;
    }
    toast.success('Cuota eliminada');
    setDeletingScheduled(null);
    await handleChanged();
  };

  const handleConfirmSettle = async () => {
    if (!settling) return;
    setSettleError(null);
    try {
      await settleCardInstallments(creditCardId, settling, context);
    } catch {
      setSettleError('No se pudo guardar. Intenta de nuevo.');
      return;
    }
    toast.success('Ya no se pedirán sus cuotas');
    setSettling(null);
    await handleChanged();
  };

  const handleConfirmUndo = async () => {
    if (!undoing) return;
    setUndoError(null);
    try {
      await undoSettleCardInstallments(creditCardId, undoing, context);
    } catch {
      setUndoError('No se pudo guardar. Intenta de nuevo.');
      return;
    }
    toast.success('Sus cuotas se vuelven a pedir');
    setUndoing(null);
    await handleChanged();
  };

  const handleScheduledDialogOpenChange = (open: boolean) => {
    if (!open) setEditingScheduled(null);
    setScheduledDialogOpen(open);
  };

  const addMenu = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="icon"
          className="size-11 rounded-xl sm:size-9"
          aria-label="Agregar cuota o plan"
        >
          <Plus className="size-4" aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onClick={() => setPlanCreateOpen(true)}>
          Agregar plan a meses
        </DropdownMenuItem>
        <DropdownMenuItem
          onClick={() => {
            setEditingScheduled(null);
            setScheduledDialogOpen(true);
          }}
        >
          Agregar cuota futura
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  return (
    <>
      {cycleLoading || commitments === 'loading' ? (
        <div className="space-y-5" role="status" aria-label="Cargando pagos y cuotas futuras">
          <PanelCardSkeleton bodyClassName="h-72" />
          <PanelCardSkeleton bodyClassName="h-24" />
        </div>
      ) : commitments === 'failed' ? (
        <GlassCard aria-label="Cuotas y pagos futuros">
          <PageState
            kind="error"
            inCard
            title="No se pudieron cargar las cuotas"
            description="Tus planes y pagos programados siguen guardados."
            onRetry={handleRetry}
          />
        </GlassCard>
      ) : (
        <RevealGroup className="space-y-5">
          <RevealItem>
            <CreditCardPaymentsChart
              paymentHistory={paymentHistory}
              installmentActivePurchases={purchases}
              cutoffDay={cutoffDay}
              dueDay={dueDay}
              paidStatement={paidStatement}
              scheduledPayments={scheduledPayments}
              installmentPlans={plans}
              ownerQueryString={ownerQueryString}
              actions={addMenu}
              onEditScheduled={handleEditScheduled}
              onDeleteScheduled={(item) => {
                setDeleteError(null);
                setDeletingScheduled(item);
              }}
              onSettlePurchase={(row) => {
                if (row.purchaseId == null) return;
                setSettleError(null);
                setSettling({ kind: 'purchase', id: row.purchaseId, name: row.title });
              }}
            />
          </RevealItem>

          {msiExposure > 0 || plansExposure > 0 ? (
            <RevealItem index={1} className="grid grid-cols-1 gap-3 min-[360px]:grid-cols-2 sm:gap-4">
              <KpiTile
                label="Saldo MSI"
                amount={msiExposure}
                icon={Layers}
                tone="info"
                subtitle="Este corte solo cobra la mensualidad"
              />
              <KpiTile
                label="Saldo del plan"
                amount={plansExposure}
                icon={CalendarRange}
                tone="pending"
                subtitle={
                  plans.length > 0
                    ? `${plans.length} plan${plans.length === 1 ? '' : 'es'}, informativo`
                    : 'Sin planes'
                }
              />
            </RevealItem>
          ) : null}

          <RevealItem index={2} className="empty:hidden">
            <CreditCardInstallmentPlansSection
              creditCardId={creditCardId}
              context={context}
              defaultDueDay={defaultDueDay}
              items={plans}
              createOpen={planCreateOpen}
              onCreateOpenChange={setPlanCreateOpen}
              onChanged={handleChanged}
              purchases={purchases}
              onSettle={(plan) => {
                setSettleError(null);
                setSettling({ kind: 'plan', id: plan.id, name: plan.name });
              }}
            />
          </RevealItem>

          <RevealItem index={3} className="empty:hidden">
            <CreditCardSettledSection
              items={settledItems}
              onUndo={(item) => {
                setUndoError(null);
                setUndoing(item);
              }}
            />
          </RevealItem>
        </RevealGroup>
      )}

      <CreditCardScheduledPaymentDialog
        open={scheduledDialogOpen}
        onOpenChange={handleScheduledDialogOpenChange}
        creditCardId={creditCardId}
        context={context}
        editingItem={editingScheduled}
        onSuccess={handleChanged}
      />

      <ConfirmDeleteDialog
        open={deletingScheduled != null}
        onOpenChange={(open) => {
          if (!open) setDeletingScheduled(null);
        }}
        onConfirm={handleConfirmDeleteScheduled}
        title="Eliminar cuota"
        description="Se quitará de tus pagos futuros. La deuda de la tarjeta no cambia."
        itemName={
          deletingScheduled
            ? `${deletingScheduled.label ?? 'Pago programado'} · ${formatCurrency(deletingScheduled.amount)} · ${formatDate(deletingScheduled.dueDate)}`
            : undefined
        }
        error={deleteError}
      />

      <ConfirmDeleteDialog
        open={settling != null}
        onOpenChange={(open) => {
          if (!open) setSettling(null);
        }}
        onConfirm={handleConfirmSettle}
        tone="default"
        title="¿Ya terminaste de pagar?"
        description="Ya no se pedirán las cuotas que faltan. La deuda de la tarjeta no cambia: si falta registrar el pago, agrégalo aparte."
        itemName={settling?.name}
        confirmLabel="Sí, ya está pagado"
        loadingLabel="Guardando…"
        error={settleError}
      />

      <ConfirmDeleteDialog
        open={undoing != null}
        onOpenChange={(open) => {
          if (!open) setUndoing(null);
        }}
        onConfirm={handleConfirmUndo}
        tone="default"
        title={undoing?.kind === 'plan' ? '¿Todavía lo estás pagando?' : '¿Todavía la estás pagando?'}
        description="Se volverán a pedir las cuotas que faltaban. La deuda de la tarjeta no cambia."
        itemName={undoing?.name}
        confirmLabel="Sí, volver a pedirlas"
        loadingLabel="Guardando…"
        error={undoError}
      />
    </>
  );
};

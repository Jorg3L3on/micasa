'use client';

import { useCallback, useEffect, useState } from 'react';
import { CalendarRange } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { GlassCard } from '@/components/glass/GlassCard';
import { StatusChip } from '@/components/glass/StatusChip';
import { EditCardPaymentPlanDialog } from '@/components/planner/EditCardPaymentPlanDialog';
import {
  clearFortnightCardPaymentPlan,
  declareFortnightCardPeriodZero,
  upsertFortnightCardPaymentPlan,
} from '@/lib/api/card-payment-plans';
import { useFinanceContext } from '@/context/finance-context';
import { formatFortnightOrdinalTitle } from '@/lib/fortnight-calendar';
import { periodObligationPrefillAmount } from '@/lib/finance/card-period-obligation';
import { formatCardObligationAmountSourceHint } from '@/lib/finance/card-statement-obligation';
import { todayCalendarDate } from '@/lib/calendar-dates';
import type { CardPaymentPlanFormValues } from '@/schemas/credit-card-payment-plan.schema';
import type { CreditCardPaymentPlanView } from '@/types/catalog';
import { cardChargeErrorMessage } from '@/components/credit-cards/over-debt-reason';
import { cn, formatCurrency } from '@/lib/utils';

type CreditCardPlannedPaymentSectionProps = {
  walletId: number;
  items: CreditCardPaymentPlanView[];
  onPlanUpdated?: () => void | Promise<void>;
  onPayCard?: (item: CreditCardPaymentPlanView) => void;
  payingFortnightId?: number | null;
  /** Opens Capturar for this fortnight (the open corte on the hero). */
  requestedCaptureFortnightId?: number | null;
  onRequestedCaptureHandled?: () => void;
};

const statusAmountClass = (
  status: CreditCardPaymentPlanView['plannerStatus'],
  hasCustomPlan: boolean,
) => {
  if (status === 'pagado') {
    return 'text-status-income';
  }
  if (status === 'vencido') {
    return 'text-destructive';
  }
  if (status === 'sin_cargo') {
    return 'text-muted-foreground';
  }
  if (status === 'falta_dato') {
    return 'text-status-pending';
  }
  return hasCustomPlan
    ? 'text-status-info'
    : 'text-foreground';
};

export const CreditCardPlannedPaymentSection = ({
  walletId,
  items,
  onPlanUpdated,
  onPayCard,
  payingFortnightId = null,
  requestedCaptureFortnightId = null,
  onRequestedCaptureHandled,
}: CreditCardPlannedPaymentSectionProps) => {
  const { context } = useFinanceContext();
  const [editingItem, setEditingItem] = useState<CreditCardPaymentPlanView | null>(
    null,
  );
  const [dialogOpen, setDialogOpen] = useState(false);
  const [planError, setPlanError] = useState<string | null>(null);

  const handleOpenDialog = useCallback((item: CreditCardPaymentPlanView) => {
    setPlanError(null);
    setEditingItem(item);
    setDialogOpen(true);
  }, []);

  // A new request opens the dialog in the same render; the parent then clears it.
  const [seenRequest, setSeenRequest] = useState<number | null>(null);
  if (requestedCaptureFortnightId !== seenRequest) {
    setSeenRequest(requestedCaptureFortnightId);
    const item = items.find(
      (row) => row.fortnightId === requestedCaptureFortnightId,
    );
    if (item) handleOpenDialog(item);
  }

  useEffect(() => {
    if (requestedCaptureFortnightId != null) onRequestedCaptureHandled?.();
  }, [requestedCaptureFortnightId, onRequestedCaptureHandled]);

  const handleSavePlan = async (data: CardPaymentPlanFormValues) => {
    if (!editingItem) return;
    setPlanError(null);
    try {
      await upsertFortnightCardPaymentPlan(
        editingItem.fortnightId,
        {
          walletId,
          plannedAmount: data.plannedAmount,
          scope: data.scope,
          cycleCount: data.cycleCount,
          validUntil: data.validUntil,
          ...(data.over_debt_reason
            ? { over_debt_reason: data.over_debt_reason }
            : {}),
        },
        context,
      );
      toast.success('Pago planeado guardado');
      await onPlanUpdated?.();
    } catch (error) {
      setPlanError(cardChargeErrorMessage(error, 'No se pudo guardar el plan'));
      throw error;
    }
  };

  const handleDeclareZero = async (scope: {
    scope?: 'this_cycle' | 'n_cycles' | 'until_date';
    cycleCount?: number;
    validUntil?: string;
  }) => {
    if (!editingItem) return;
    setPlanError(null);
    try {
      await declareFortnightCardPeriodZero(
        editingItem.fortnightId,
        walletId,
        context,
        scope,
      );
      toast.success('Este ciclo quedó en $0');
      await onPlanUpdated?.();
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'No se pudo declarar el ciclo';
      setPlanError(message);
      throw error;
    }
  };

  const handleClearPlan = async () => {
    if (!editingItem) return;
    setPlanError(null);
    try {
      await clearFortnightCardPaymentPlan(
        editingItem.fortnightId,
        walletId,
        context,
      );
      toast.success('Se quitó el monto planeado');
      await onPlanUpdated?.();
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'No se pudo restablecer';
      setPlanError(message);
      throw error;
    }
  };

  if (items.length === 0) {
    return null;
  }

  return (
    <>
      <GlassCard
        icon={CalendarRange}
        title="Pago en planeación"
        subtitle="Cuánto pagarás en la quincena; no cambia la deuda total."
      >
        <ul className="divide-y divide-border/40">
          {items.map((item) => {
            const hasCustomPlan =
              item.plannedPayment != null && item.plannedPayment > 0;
            const isStalePlan = item.isStaleFullyCoveredPlan === true;
            const fortnightPaid = item.paymentsAppliedToFortnight ?? 0;
            const sourceHint = formatCardObligationAmountSourceHint(
              item.obligationAmountSource,
              item.isEstimate,
            );
            const isMissingPayment = item.plannerStatus === 'falta_dato';
            const displayAmount =
              item.plannerStatus === 'pagado'
                ? fortnightPaid > 0
                  ? fortnightPaid
                  : item.paymentsAppliedToStatement > 0
                    ? item.paymentsAppliedToStatement
                    : item.targetAmount
                : item.plannerStatus === 'sin_cargo' || isMissingPayment
                  ? 0
                  : item.effectiveAmount;
            const statementMismatch =
              item.plannerStatus === 'pagado' &&
              fortnightPaid > 0 &&
              item.paymentsAppliedToStatement === 0;
            const isPending =
              (item.plannerStatus === 'por_pagar' ||
                item.plannerStatus === 'vencido') &&
              item.effectiveAmount > 0;
            const corteIsOpen =
              item.statementDueDate.slice(0, 10) < todayCalendarDate();
            const timingLabel = item.isCurrentFortnight
              ? 'Quincena en curso'
              : corteIsOpen
                ? 'Corte de este estado'
                : 'Próxima quincena';
            const amountLabel =
              item.plannerStatus === 'pagado'
                ? `Pagado esta quincena: ${formatCurrency(displayAmount)}`
                : item.plannerStatus === 'sin_cargo'
                  ? 'Sin cargo'
                  : isMissingPayment
                    ? 'Falta el pago del corte'
                    : `Planeado: ${formatCurrency(displayAmount)}`;
            const canDeclareZero =
              !item.declaredZero &&
              item.outstandingBalance > 0 &&
              (item.periodObligation?.confidence === 'missing' ||
                item.obligationAmountSource === 'none');
            const canPay = onPayCard != null && isPending;
            const editLabel =
              canDeclareZero || isMissingPayment
                ? 'Capturar'
                : item.plannerStatus !== 'sin_cargo' || item.declaredZero
                  ? 'Editar monto'
                  : null;

            return (
              <li key={item.fortnightId} className="space-y-2 py-3 first:pt-0 last:pb-0">
                <div className="min-w-0">
                  <div className="flex items-start justify-between gap-3">
                    <p className="min-w-0 text-sm font-medium text-foreground">
                      {formatFortnightOrdinalTitle(item.period, item.month, item.year)}
                      <span className="block text-xs font-normal text-muted-foreground">
                        {timingLabel}
                      </span>
                    </p>
                    <span className="flex shrink-0 flex-col items-end gap-1">
                      <span
                        className={cn(
                          'font-sans text-sm font-bold tabular-nums',
                          statusAmountClass(item.plannerStatus, hasCustomPlan),
                        )}
                        aria-label={amountLabel}
                      >
                        {isMissingPayment ? '—' : formatCurrency(displayAmount)}
                      </span>
                      {isStalePlan ? <StatusChip tone="pending">Plan cubierto</StatusChip> : null}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {item.plannerStatus === 'pagado' ? (
                      <>Pagado esta quincena</>
                    ) : isMissingPayment ? (
                      <>Falta el pago del corte</>
                    ) : item.declaredZero ? (
                      <>Este ciclo es $0</>
                    ) : item.plannerStatus === 'sin_cargo' ? (
                      <>Sin cargo en esta quincena</>
                    ) : (
                      <>
                        Toca pagar:{' '}
                        {item.periodObligation?.confidence === 'missing' ||
                        item.periodObligation?.amount == null
                          ? '—'
                          : formatCurrency(item.periodObligation.amount)}
                        {hasCustomPlan
                          ? ' · monto planeado'
                          : item.periodObligation?.basis === 'minimum'
                            ? ' · pago mínimo'
                            : null}
                      </>
                    )}
                    {isStalePlan ? (
                      <>
                        <span className="text-muted-foreground"> · </span>
                        <span className="text-status-pending">
                          Limpia el plan; ya no afecta pendientes
                        </span>
                      </>
                    ) : null}
                    {statementMismatch ? (
                      <>
                        <span className="text-muted-foreground"> · </span>
                        <span className="text-muted-foreground">
                          Pago en quincena; el banco aplica al corte
                        </span>
                      </>
                    ) : null}
                    {sourceHint ? (
                      <>
                        <span className="text-muted-foreground"> · </span>
                        <span
                          className={cn(
                            item.isEstimate && 'text-status-pending',
                          )}
                        >
                          {sourceHint}
                        </span>
                      </>
                    ) : null}
                  </p>
                  {item.periodObligation?.overRecordedMessage ? (
                    <p className="mt-0.5 text-caption text-muted-foreground">
                      {item.periodObligation.overRecordedMessage}
                    </p>
                  ) : null}
                </div>
                {editLabel || canPay ? (
                  <div className="flex flex-wrap gap-2">
                    {canPay ? (
                      <Button
                        type="button"
                        variant="outline"
                        className="h-11 rounded-xl px-4 sm:h-9"
                        disabled={
                          item.outstandingBalance <= 0 || payingFortnightId === item.fortnightId
                        }
                        onClick={() => onPayCard?.(item)}
                        aria-busy={payingFortnightId === item.fortnightId}
                        aria-label={`Registrar pago: ${item.fortnightLabel}`}
                      >
                        {payingFortnightId === item.fortnightId ? 'Guardando…' : 'Pagar'}
                      </Button>
                    ) : null}
                    {editLabel ? (
                      <Button
                        type="button"
                        variant={canPay ? 'ghost' : 'outline'}
                        className="h-11 rounded-xl px-4 sm:h-9"
                        onClick={() => handleOpenDialog(item)}
                        aria-label={
                          editLabel === 'Capturar'
                            ? `Capturar pago del corte: ${item.fortnightLabel}`
                            : `Editar pago planeado: ${item.fortnightLabel}`
                        }
                      >
                        {editLabel}
                      </Button>
                    ) : null}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      </GlassCard>

      {editingItem ? (
        <EditCardPaymentPlanDialog
          open={dialogOpen}
          onOpenChange={(open) => {
            setDialogOpen(open);
            if (!open) {
              setEditingItem(null);
              setPlanError(null);
            }
          }}
          onSave={handleSavePlan}
          onClearPlan={
            (editingItem.plannedPayment != null &&
              editingItem.plannedPayment > 0) ||
            editingItem.declaredZero
              ? handleClearPlan
              : undefined
          }
          onDeclareZero={
            !editingItem.declaredZero &&
            editingItem.outstandingBalance > 0 &&
            (editingItem.periodObligation?.confidence === 'missing' ||
              editingItem.obligationAmountSource === 'none')
              ? handleDeclareZero
              : undefined
          }
          walletName="esta tarjeta"
          fortnightLabel={editingItem.fortnightLabel}
          knownPeriodAmount={periodObligationPrefillAmount(
            editingItem.periodObligation,
          )}
          outstandingBalance={editingItem.outstandingBalance}
          initialPlannedAmount={
            editingItem.plannedPayment != null &&
            editingItem.plannedPayment > 0
              ? editingItem.plannedPayment
              : (periodObligationPrefillAmount(editingItem.periodObligation) ??
                0)
          }
          initialScope={editingItem.planScope ?? 'this_cycle'}
          initialCycleCount={editingItem.planCycleCount}
          initialValidUntil={editingItem.planValidUntil}
          initialOverDebtReason={editingItem.overDebtReason ?? null}
          hasCustomPlan={
            editingItem.plannedPayment != null &&
            editingItem.plannedPayment > 0
          }
          error={planError}
        />
      ) : null}
    </>
  );
};

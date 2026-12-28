'use client';

import { Ban, ChevronRight, Flag, Pause, Trash2 } from 'lucide-react';
import { ErrorBanner } from '@/components/error-banner';
import {
  useDialogSubmit,
  useLoanDialogs,
  type LoanConfirmAction,
} from '@/components/loans/dialogs/loan-dialogs-context';
import { CARD_BUTTON_CLASS, ROW_BUTTON_CLASS } from '@/components/loans/loan-look';
import {
  OVERLAY_GROUPED_CARD_CLASS,
  OVERLAY_PRIMARY_BUTTON_CLASS,
} from '@/components/overlay/overlay-form';
import { Button } from '@/components/ui/button';
import { deleteLoan, updateLoan } from '@/lib/api/loans';
import { estimateLoanPayoff } from '@/lib/finance/loan-payoff-estimate';
import { cn, formatCurrency } from '@/lib/utils';
import type { LoanListItem } from '@/types/loans';

const ICONS = { pause: Pause, cancel: Ban, delete: Trash2 } as const;

export const confirmTitle = (action: LoanConfirmAction, loan: LoanListItem): string =>
  `¿${{ pause: 'Pausar', cancel: 'Cancelar', delete: 'Eliminar' }[action]} ${loan.name}?`;

const bodyText = (action: LoanConfirmAction, loan: LoanListItem): string => {
  if (action === 'pause') {
    return 'Deja de contar en lo que debes y en tus próximos pagos. No se borra nada y lo puedes reanudar cuando quieras.';
  }
  if (action === 'cancel') {
    return `${
      loan.remainingPayments === 1
        ? 'La cuota que falta deja'
        : `Las ${loan.remainingPayments} cuotas que faltan dejan`
    } de contar. Los pagos que ya hiciste se quedan en tu historial. No lo podrás reactivar.`;
  }
  // Payments shared with other loans of the lender keep their expense.
  const shared = (loan.payments ?? []).some((row) => row.lenderPaymentId != null);
  return shared
    ? 'Se borran el préstamo y su calendario. Lo que pagaste cuota por cuota regresa a tus billeteras; los pagos hechos al prestamista se quedan como gasto. No se puede deshacer.'
    : 'Se borran el préstamo, su calendario y los gastos de sus pagos. Esos pagos regresan a tus billeteras. No se puede deshacer.';
};

export const LoanConfirm = ({
  action,
  loan,
}: {
  action: LoanConfirmAction;
  loan: LoanListItem;
}) => {
  const { context, finish, back, replace } = useLoanDialogs();
  const { submitting, error, submit } = useDialogSubmit();
  const Icon = ICONS[action];
  const destructive = action !== 'pause';
  const offerPayoff =
    destructive &&
    loan.status === 'ACTIVE' &&
    loan.lenderId != null &&
    estimateLoanPayoff(loan).hasInterest;

  const handleConfirm = () =>
    submit(async () => {
      if (action === 'delete') {
        await deleteLoan(loan.id, context);
        await finish(`${loan.name} eliminado`);
        return;
      }
      await updateLoan(
        loan.id,
        { status: action === 'pause' ? 'PAUSED' : 'CANCELLED' },
        context,
      );
      await finish(action === 'pause' ? `${loan.name} en pausa` : `${loan.name} cancelado`);
    });

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col items-center pt-2 text-center">
        <span
          className={cn(
            'grid size-14 place-items-center rounded-full border',
            destructive
              ? 'border-destructive/50 bg-destructive/15 text-destructive'
              : 'border-border bg-muted text-foreground dark:border-white/10',
          )}
        >
          <Icon aria-hidden className="size-6" />
        </span>
        <p className="mt-4 text-lg font-semibold text-balance">{confirmTitle(action, loan)}</p>
        <p className="mt-1 text-sm text-muted-foreground tabular-nums">
          {loan.lender}
          {loan.remainingAmount > 0 ? ` · faltan ${formatCurrency(loan.remainingAmount)}` : ''}
        </p>
        <p className="mt-3 text-sm leading-relaxed text-pretty">{bodyText(action, loan)}</p>
      </div>
      {offerPayoff ? (
        <button
          type="button"
          onClick={() => replace({ kind: 'payoff', lenderId: loan.lenderId!, loanId: loan.id })}
          className={cn(
            OVERLAY_GROUPED_CARD_CLASS,
            ROW_BUTTON_CLASS,
            'flex min-h-14 items-center gap-3 px-3.5 py-2.5',
          )}
        >
          <Flag aria-hidden className="size-5 shrink-0 text-status-success" />
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-medium">¿Ya lo pagaste completo?</span>
            <span className="mt-0.5 block text-xs text-muted-foreground">
              Usa Liquidar y guarda cuánto ahorraste
            </span>
          </span>
          <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        </button>
      ) : null}
      {error ? <ErrorBanner>{error}</ErrorBanner> : null}
      <Button
        type="button"
        variant={destructive ? 'destructive' : 'default'}
        className={OVERLAY_PRIMARY_BUTTON_CLASS}
        disabled={submitting}
        onClick={() => void handleConfirm()}
      >
        {submitting
          ? 'Guardando…'
          : { pause: 'Pausar', cancel: 'Cancelar préstamo', delete: 'Eliminar préstamo' }[action]}
      </Button>
      <button
        type="button"
        disabled={submitting}
        onClick={back}
        className={cn(CARD_BUTTON_CLASS, 'w-full rounded-xl')}
      >
        Volver
      </button>
    </div>
  );
};

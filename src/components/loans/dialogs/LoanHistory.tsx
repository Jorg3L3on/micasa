'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { ErrorBanner } from '@/components/error-banner';
import { DayBadge, DialogAmount } from '@/components/loans/dialogs/loan-dialog-kit';
import {
  useDialogSubmit,
  useLoanDialogs,
} from '@/components/loans/dialogs/loan-dialogs-context';
import { CARD_BUTTON_CLASS, MONEY_CLASS } from '@/components/loans/loan-look';
import { plural } from '@/components/loans/loan-text';
import {
  OVERLAY_GROUPED_CARD_CLASS,
  OVERLAY_PRIMARY_BUTTON_CLASS,
  OVERLAY_SECONDARY_BUTTON_CLASS,
  OverlayHint,
} from '@/components/overlay/overlay-form';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { getLender, undoLenderPayment } from '@/lib/api/lenders';
import { formatDayMonth } from '@/lib/calendar-dates';
import { buildLoanHistory, type LoanHistoryEntry } from '@/lib/finance/loan-payment-history';
import { cn, formatCurrency } from '@/lib/utils';
import type { LenderListItem, LenderPaymentListItem } from '@/types/lenders';

const FIRST_ROWS = 12;

const entryTitle = (entry: LoanHistoryEntry): string => {
  if (entry.payoff) return `Liquidaste por ${formatCurrency(entry.amount)}`;
  return `${entry.payroll ? 'Te descontaron' : 'Pagaste'} ${formatCurrency(entry.amount)}`;
};

const entryDetail = (entry: LoanHistoryEntry): string => {
  const what =
    entry.rows.length === 1
      ? entry.rows[0]!.loan.name
      : plural(entry.rows.length, 'cuota', 'cuotas');
  const from = entry.payroll ? 'Nómina' : (entry.walletName ?? 'Sin billetera');
  return `${what} · ${from}`;
};

/** Payments already made to a lender, or of one loan. */
export const LoanHistory = ({
  lender,
  loanId,
}: {
  lender: LenderListItem | null;
  loanId?: number;
}) => {
  const { loans: allLoans, context, go, showChanges } = useLoanDialogs();
  const loan = loanId == null ? null : allLoans.find((row) => row.id === loanId);
  const loans = useMemo(
    () =>
      allLoans.filter((row) =>
        loanId == null ? row.lenderId === (lender?.id ?? null) : row.id === loanId,
      ),
    [allLoans, lender?.id, loanId],
  );
  const [payments, setPayments] = useState<LenderPaymentListItem[] | null>(
    lender ? null : [],
  );
  const [error, setError] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const lenderId = lender?.id ?? null;

  const load = useCallback(async () => {
    if (lenderId == null) return;
    try {
      const detail = await getLender(lenderId, context);
      setPayments(detail.payments);
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo cargar el historial');
    }
  }, [context, lenderId]);

  // After an undo the lender changes, so its payments load again.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- state changes after the request
    void load();
  }, [load, lender]);

  const entries = useMemo(
    () => (payments ? buildLoanHistory(loans, payments) : []),
    [loans, payments],
  );
  const paid = loans.reduce((sum, row) => sum + row.paidAmount, 0);
  const lastId = lender?.recentPayments?.[0]?.id;
  const hidden = showAll ? 0 : Math.max(0, entries.length - FIRST_ROWS);
  const changesOf = loan
    ? ({ type: 'Loan', id: loan.id, name: loan.name } as const)
    : lender
      ? ({ type: 'Lender', id: lender.id, name: lender.name } as const)
      : null;

  const handleUndo = (entry: LoanHistoryEntry) => {
    if (entry.lenderPaymentId != null) {
      go({ kind: 'undo', lenderId: lender!.id });
      return;
    }
    const row = entry.rows[0]!;
    go({ kind: 'installment', loanId: row.loan.id, paymentId: row.payment.id });
  };

  /** The newest one, when it can be taken back in a single step. */
  const canUndo = (entry: LoanHistoryEntry, index: number): boolean =>
    index === 0 &&
    !entry.payroll &&
    (entry.lenderPaymentId != null
      ? entry.lenderPaymentId === lastId
      : entry.rows.length === 1);

  return (
    <div className="flex flex-col gap-3">
      <div>
        <p className="text-sm font-semibold">{loan?.name ?? lender?.name ?? 'Sin prestamista'}</p>
        <p className="mt-0.5 text-xs text-muted-foreground tabular-nums">
          Llevas pagados {formatCurrency(paid)}
        </p>
      </div>
      {error ? (
        <>
          <ErrorBanner>{error}</ErrorBanner>
          <button
            type="button"
            onClick={() => void load()}
            className={cn(CARD_BUTTON_CLASS, 'self-start')}
          >
            Reintentar
          </button>
        </>
      ) : payments == null ? (
        <div className="space-y-2" aria-busy="true" aria-label="Cargando historial">
          {[0, 1, 2].map((row) => (
            <Skeleton key={row} className="h-14 w-full rounded-xl" />
          ))}
        </div>
      ) : entries.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted-foreground">
          Aún no registras pagos aquí.
        </p>
      ) : (
        <ol className={OVERLAY_GROUPED_CARD_CLASS} aria-label="Pagos hechos">
          {entries.slice(0, entries.length - hidden).map((entry, index) => (
            <li key={entry.key} className="flex min-h-15 items-center gap-3 px-3 py-2">
              <DayBadge ymd={entry.paidAt} />
              <div className="min-w-0 flex-1">
                <p className={cn('text-sm font-medium', MONEY_CLASS)}>{entryTitle(entry)}</p>
                <p className="mt-0.5 truncate text-xs text-muted-foreground">
                  {entryDetail(entry)}
                </p>
                {entry.payoff && entry.payoff.savedAmount > 1 ? (
                  <p className="mt-0.5 text-xs text-status-success tabular-nums">
                    Te ahorraste {formatCurrency(entry.payoff.savedAmount)}
                  </p>
                ) : null}
              </div>
              {canUndo(entry, index) ? (
                <button
                  type="button"
                  onClick={() => handleUndo(entry)}
                  className={cn(CARD_BUTTON_CLASS, 'rounded-full')}
                >
                  Deshacer
                </button>
              ) : null}
            </li>
          ))}
        </ol>
      )}
      {hidden > 0 ? (
        <button
          type="button"
          onClick={() => setShowAll(true)}
          className={cn(CARD_BUTTON_CLASS, 'w-full rounded-xl')}
        >
          Ver {plural(hidden, 'pago anterior', 'pagos anteriores')}
        </button>
      ) : null}
      {changesOf ? (
        <Button
          type="button"
          variant="ghost"
          className={cn(OVERLAY_SECONDARY_BUTTON_CLASS, 'h-11 text-muted-foreground')}
          onClick={() => showChanges(changesOf)}
        >
          Ver quién cambió qué
        </Button>
      ) : null}
    </div>
  );
};

/** Takes back the last payment to a lender: money, expense and installments. */
export const UndoPaymentForm = ({
  lender,
  payment,
}: {
  lender: LenderListItem;
  payment: LenderPaymentListItem;
}) => {
  const { loans, context, finish } = useLoanDialogs();
  const { submitting, error, submit } = useDialogSubmit();
  const rows = loans.flatMap((loan) =>
    (loan.payments ?? [])
      .filter((row) => row.lenderPaymentId === payment.id && row.status === 'PAID')
      .map((row) => ({ loan, row })),
  );
  const listed = rows.reduce((sum, { row }) => sum + row.amount, 0);
  const extra = Math.round((payment.amount - listed) * 100) / 100;

  return (
    <div className="flex flex-col gap-3">
      <DialogAmount amount={payment.amount}>
        {payment.payoff ? 'Liquidación con' : 'Pago a'} {lender.name} del{' '}
        {formatDayMonth(payment.paidAt)}
      </DialogAmount>
      <ul className={OVERLAY_GROUPED_CARD_CLASS} aria-label="Qué vuelve a quedar por pagar">
        {rows.map(({ loan, row }) => (
          <li key={row.id} className="flex min-h-14 items-center gap-3 px-3.5 py-2">
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">{loan.name}</p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {payment.payoff
                  ? 'Vuelve a quedar activo con sus cuotas'
                  : 'Vuelve a quedar por pagar'}
              </p>
            </div>
            <span className={cn('text-sm font-semibold', MONEY_CLASS)}>
              {formatCurrency(row.amount)}
            </span>
          </li>
        ))}
        {extra > 0 ? (
          <li className="flex min-h-14 items-center gap-3 px-3.5 py-2">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium">Lo que pagaste de más</p>
              <p className="mt-0.5 text-xs text-muted-foreground">Vuelve a las últimas cuotas</p>
            </div>
            <span className={cn('text-sm font-semibold', MONEY_CLASS)}>
              {formatCurrency(extra)}
            </span>
          </li>
        ) : null}
      </ul>
      <OverlayHint>
        {payment.mode === 'WALLET' && payment.sourceWalletName
          ? `Regresan ${formatCurrency(payment.amount)} a ${payment.sourceWalletName} y se borra el gasto.`
          : 'No se movió ninguna billetera, así que tus saldos no cambian.'}
      </OverlayHint>
      {error ? <ErrorBanner>{error}</ErrorBanner> : null}
      <Button
        type="button"
        className={OVERLAY_PRIMARY_BUTTON_CLASS}
        disabled={submitting}
        onClick={() =>
          void submit(async () => {
            await undoLenderPayment(lender.id, payment.id, context);
            await finish(
              payment.payoff ? 'La liquidación se deshizo' : 'El pago volvió a pendiente',
            );
          })
        }
      >
        {submitting ? 'Deshaciendo…' : 'Deshacer este pago'}
      </Button>
    </div>
  );
};

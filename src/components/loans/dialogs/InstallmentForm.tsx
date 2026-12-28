'use client';

import { useState } from 'react';
import { ErrorBanner } from '@/components/error-banner';
import {
  DialogAmount,
  DialogTabs,
  PayFields,
  shortWalletText,
  usePayDraft,
} from '@/components/loans/dialogs/loan-dialog-kit';
import {
  useDialogSubmit,
  useLoanDialogs,
} from '@/components/loans/dialogs/loan-dialogs-context';
import {
  OVERLAY_PRIMARY_BUTTON_CLASS,
  OverlayHint,
} from '@/components/overlay/overlay-form';
import { Button } from '@/components/ui/button';
import { applyLoanPaymentAction } from '@/lib/api/loans';
import { formatDayMonth } from '@/lib/calendar-dates';
import { isPayrollLoan } from '@/lib/finance/loans-overview';
import { formatCurrency } from '@/lib/utils';
import type {
  LoanListItem,
  LoanPaymentActionValue,
  LoanPaymentListItem,
} from '@/types/loans';

const helpText = (action: LoanPaymentActionValue, payroll: boolean): string => {
  switch (action) {
    case 'MARK_PAID':
      return 'Sale de tu billetera y queda como gasto.';
    case 'MARK_PAID_EXTERNAL':
      return payroll
        ? 'Queda pagada. No sale de ninguna billetera porque ya te la descontaron.'
        : 'Queda pagada sin mover ninguna billetera. Úsalo si ya la pagaste por otro lado.';
    case 'SKIP':
      return 'No la pagas ahora, pero la sigues debiendo.';
    case 'CANCEL':
      return 'Sale del calendario y ya no cuenta en lo que debes.';
    case 'MARK_SCHEDULED':
      return 'Regresa a tus próximos pagos.';
  }
};

/** One installment that is still open: pay it, skip it or take it out. */
const OpenInstallment = ({
  loan,
  payment,
}: {
  loan: LoanListItem;
  payment: LoanPaymentListItem;
}) => {
  const { fundingWallets, context, finish, todayYmd } = useLoanDialogs();
  const { submitting, error, submit } = useDialogSubmit();
  const payroll = isPayrollLoan(loan);
  const skipped = payment.status === 'SKIPPED';
  const [action, setAction] = useState<LoanPaymentActionValue>(
    payroll ? 'MARK_PAID_EXTERNAL' : 'MARK_PAID',
  );
  const defaultWalletId = [payment.sourceWalletId, loan.sourceWalletId, loan.linkedWalletId].find(
    (id) => fundingWallets.some((wallet) => wallet.id === id),
  );
  const [draft, updateDraft] = usePayDraft(defaultWalletId ? String(defaultWalletId) : '');
  const paysFromWallet = action === 'MARK_PAID';
  const pays = paysFromWallet || action === 'MARK_PAID_EXTERNAL';
  const warning = paysFromWallet
    ? shortWalletText(fundingWallets, draft, payment.amount)
    : null;
  const needsWallet = paysFromWallet && !draft.walletId;

  const label: Record<LoanPaymentActionValue, string> = {
    MARK_PAID: `Pagar ${formatCurrency(payment.amount)}`,
    MARK_PAID_EXTERNAL: 'Marcar como pagada',
    SKIP: 'Omitir esta cuota',
    CANCEL: 'Quitar esta cuota',
    MARK_SCHEDULED: 'Dejarla por pagar',
  };
  const doneText: Record<LoanPaymentActionValue, string> = {
    MARK_PAID: `Cuota ${payment.sequence} de ${loan.name} pagada`,
    MARK_PAID_EXTERNAL: `Cuota ${payment.sequence} de ${loan.name} pagada`,
    SKIP: `Cuota ${payment.sequence} omitida`,
    CANCEL: `Cuota ${payment.sequence} quitada`,
    MARK_SCHEDULED: `Cuota ${payment.sequence} por pagar`,
  };

  const handleSubmit = () =>
    submit(async () => {
      await applyLoanPaymentAction(
        payment.id,
        {
          action,
          note: draft.note.trim() || payment.note,
          ...(pays ? { paidAt: draft.paidAt } : {}),
          ...(paysFromWallet ? { sourceWalletId: Number(draft.walletId) } : {}),
        },
        context,
      );
      await finish(doneText[action], pays ? 'close' : 'back');
    });

  return (
    <form
      className="flex flex-col gap-3"
      aria-busy={submitting}
      onSubmit={(event) => {
        event.preventDefault();
        if (!warning && !needsWallet) void handleSubmit();
      }}
    >
      <DialogAmount amount={payment.amount}>
        {loan.name} · {payment.dueDate < todayYmd ? 'venció' : 'vence'} el{' '}
        {formatDayMonth(payment.dueDate)}
      </DialogAmount>
      <DialogTabs
        value={action}
        onChange={setAction}
        ariaLabel="Qué hacer con esta cuota"
        options={[
          ...(payroll ? [] : [{ value: 'MARK_PAID' as const, label: 'Pagar' }]),
          { value: 'MARK_PAID_EXTERNAL', label: payroll ? 'Descontada' : 'Ya pagada' },
          skipped
            ? { value: 'MARK_SCHEDULED', label: 'Retomar' }
            : { value: 'SKIP', label: 'Omitir' },
          { value: 'CANCEL', label: 'Quitar' },
        ]}
      />
      <OverlayHint>{helpText(action, payroll)}</OverlayHint>
      {pays ? (
        <PayFields
          draft={draft}
          onChange={updateDraft}
          wallets={fundingWallets}
          showWallet={paysFromWallet}
          showExternal={false}
        />
      ) : null}
      {error ?? warning ? <ErrorBanner>{error ?? warning}</ErrorBanner> : null}
      <Button
        type="submit"
        className={OVERLAY_PRIMARY_BUTTON_CLASS}
        disabled={submitting || needsWallet || warning != null}
      >
        {submitting ? 'Guardando…' : needsWallet ? 'Elige una billetera' : label[action]}
      </Button>
    </form>
  );
};

/** A paid installment. One paid together with others is undone as a whole. */
const PaidInstallment = ({
  loan,
  payment,
}: {
  loan: LoanListItem;
  payment: LoanPaymentListItem;
}) => {
  const { lenders, context, finish, go } = useLoanDialogs();
  const { submitting, error, submit } = useDialogSubmit();
  const last = lenders.find((row) => row.id === loan.lenderId)?.recentPayments?.[0];
  const together = payment.lenderPaymentId != null;
  const isLast = together && last?.id === payment.lenderPaymentId;

  return (
    <div className="flex flex-col gap-3">
      <DialogAmount amount={payment.amount}>
        {loan.name} · pagada el {formatDayMonth(payment.paidAt ?? payment.dueDate)}
      </DialogAmount>
      <OverlayHint>
        {!together
          ? payment.sourceWalletId != null
            ? 'La cuota vuelve a quedar por pagar y el dinero regresa a la billetera de donde salió.'
            : 'La cuota vuelve a quedar por pagar. No se movió ninguna billetera.'
          : isLast
            ? `Se registró dentro de un pago a ${loan.lender}. Se deshace el pago completo.`
            : `Se registró dentro de un pago a ${loan.lender}. Para deshacerlo, primero deshaz los pagos más nuevos.`}
      </OverlayHint>
      {error ? <ErrorBanner>{error}</ErrorBanner> : null}
      {!together ? (
        <Button
          type="button"
          className={OVERLAY_PRIMARY_BUTTON_CLASS}
          disabled={submitting}
          onClick={() =>
            void submit(async () => {
              await applyLoanPaymentAction(
                payment.id,
                { action: 'MARK_SCHEDULED', note: payment.note },
                context,
              );
              await finish('El pago volvió a pendiente', 'back');
            })
          }
        >
          {submitting ? 'Deshaciendo…' : 'Deshacer este pago'}
        </Button>
      ) : (
        <Button
          type="button"
          className={OVERLAY_PRIMARY_BUTTON_CLASS}
          onClick={() =>
            go(
              isLast
                ? { kind: 'undo', lenderId: loan.lenderId! }
                : { kind: 'history', lenderId: loan.lenderId },
            )
          }
        >
          {isLast ? 'Ver el pago completo' : 'Ver historial'}
        </Button>
      )}
    </div>
  );
};

export const InstallmentForm = (props: {
  loan: LoanListItem;
  payment: LoanPaymentListItem;
}) =>
  props.payment.status === 'PAID' ? (
    <PaidInstallment {...props} />
  ) : (
    <OpenInstallment {...props} />
  );

'use client';

import { useState } from 'react';
import { ErrorBanner } from '@/components/error-banner';
import {
  CHECK_CARD_CLASS,
  CheckRow,
  PayFields,
  sharedWalletId,
  shortWalletText,
  usePayDraft,
} from '@/components/loans/dialogs/loan-dialog-kit';
import {
  useDialogSubmit,
  useLoanDialogs,
} from '@/components/loans/dialogs/loan-dialogs-context';
import {
  AmountRow,
  OVERLAY_GROUPED_CARD_CLASS,
  OVERLAY_PRIMARY_BUTTON_CLASS,
  OverlayHint,
} from '@/components/overlay/overlay-form';
import { Button } from '@/components/ui/button';
import { payLender } from '@/lib/api/lenders';
import { formatDayMonth } from '@/lib/calendar-dates';
import { getScheduledPayments, isPayrollLoan } from '@/lib/finance/loans-overview';
import { formatCurrency } from '@/lib/utils';
import type { LenderListItem } from '@/types/lenders';

const sumAmounts = (rows: readonly { amount: number }[]): number =>
  Math.round(rows.reduce((total, row) => total + row.amount, 0) * 100) / 100;

/** One payment to a lender, for the installments that are due. */
export const LenderPayForm = ({ lender }: { lender: LenderListItem }) => {
  const { fundingWallets, context, finish } = useLoanDialogs();
  const { submitting, error, submit } = useDialogSubmit();
  const { included } = lender.payWindow;
  const loansById = new Map(lender.loans.map((loan) => [loan.id, loan]));
  const [excluded, setExcluded] = useState<ReadonlySet<number>>(new Set());
  /** Null follows what is selected. */
  const [typed, setTyped] = useState<number | null>(null);
  const [draft, updateDraft] = usePayDraft(
    sharedWalletId(
      included.flatMap((row) => loansById.get(row.loanId) ?? []),
      fundingWallets,
    ),
  );

  const selected = included.filter((row) => !excluded.has(row.id));
  const due = sumAmounts(selected);
  const amount = typed ?? due;
  const walletLoans = lender.loans.filter(
    (loan) => loan.status === 'ACTIVE' && !isPayrollLoan(loan),
  );
  const chosenLoanIds = new Set(selected.map((row) => row.loanId));
  const chosenLoans = walletLoans.filter((loan) => chosenLoanIds.has(loan.id));
  const limit = sumAmounts(chosenLoans.flatMap(getScheduledPayments));
  const owed = sumAmounts(
    lender.loans
      .filter((loan) => loan.status === 'ACTIVE')
      .map((loan) => ({ amount: loan.remainingAmount })),
  );

  const warning =
    selected.length === 0
      ? null
      : amount > limit + 0.001
        ? chosenLoans.length === walletLoans.length
          ? `A ${lender.name} solo le debes ${formatCurrency(limit)}.`
          : `De lo que elegiste solo debes ${formatCurrency(limit)}.`
        : shortWalletText(fundingWallets, draft, amount);
  const needsWallet = !draft.external && !draft.walletId;
  const ready = selected.length > 0 && amount > 0 && !warning && !needsWallet;

  const hint =
    amount === due
      ? `Después te faltarán ${formatCurrency(Math.max(0, owed - amount))}`
      : amount < due
        ? `Quedan ${formatCurrency(due - amount)} de esta cuota por pagar`
        : `Los ${formatCurrency(amount - due)} de más acortan el final del préstamo`;

  const buttonLabel =
    selected.length === 0
      ? 'Elige una cuota'
      : !(amount > 0)
        ? 'Escribe el monto'
        : needsWallet
          ? 'Elige una billetera'
          : `${draft.external ? 'Registrar' : 'Pagar'} ${formatCurrency(amount)}`;

  const handleToggle = (paymentId: number, checked: boolean) => {
    const next = new Set(excluded);
    if (checked) next.delete(paymentId);
    else next.add(paymentId);
    setExcluded(next);
    setTyped(null);
  };

  const handleSubmit = () =>
    submit(async () => {
      await payLender(
        lender.id,
        {
          mode: draft.external ? 'EXTERNAL' : 'WALLET',
          paidAt: draft.paidAt,
          sourceWalletId: draft.external ? null : Number(draft.walletId),
          note: draft.note.trim() || null,
          excludePaymentIds: [...excluded],
          amount,
        },
        context,
      );
      await finish(`Pago a ${lender.name} registrado`);
    });

  return (
    <form
      className="flex flex-col gap-3"
      aria-busy={submitting}
      onSubmit={(event) => {
        event.preventDefault();
        if (ready) void handleSubmit();
      }}
    >
      <ul className="flex flex-col gap-2" aria-label="Cuotas de este pago">
        {included.map((row) => (
          <li key={row.id} className={CHECK_CARD_CLASS}>
            <CheckRow
              checked={!excluded.has(row.id)}
              onChange={(checked) => handleToggle(row.id, checked)}
              title={row.loanName}
              detail={`Cuota ${row.sequence} de ${
                loansById.get(row.loanId)?.paymentCount ?? row.sequence
              } · ${formatDayMonth(row.dueDate)}`}
              trailing={formatCurrency(row.amount)}
            />
          </li>
        ))}
      </ul>

      <div className={OVERLAY_GROUPED_CARD_CLASS}>
        <AmountRow
          value={amount}
          onChange={setTyped}
          grouped
          ariaLabel={`Monto del pago a ${lender.name}`}
        />
      </div>
      {selected.length > 0 && amount > 0 && !(warning && amount > limit) ? (
        <OverlayHint>{hint}</OverlayHint>
      ) : null}

      <PayFields draft={draft} onChange={updateDraft} wallets={fundingWallets} />

      {error ?? warning ? <ErrorBanner>{error ?? warning}</ErrorBanner> : null}
      <Button
        type="submit"
        className={OVERLAY_PRIMARY_BUTTON_CLASS}
        disabled={submitting || !ready}
      >
        {submitting ? 'Guardando…' : buttonLabel}
      </Button>
    </form>
  );
};

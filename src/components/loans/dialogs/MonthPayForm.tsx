'use client';

import { useMemo, useState } from 'react';
import { ErrorBanner } from '@/components/error-banner';
import {
  CHECK_CARD_CLASS,
  CheckRow,
  DialogAmount,
  EACH_LOAN_WALLET,
  PayFields,
  shortWalletText,
  usePayDraft,
} from '@/components/loans/dialogs/loan-dialog-kit';
import {
  useDialogSubmit,
  useLoanDialogs,
} from '@/components/loans/dialogs/loan-dialogs-context';
import { LenderLogo } from '@/components/loans/loan-look';
import { plural } from '@/components/loans/loan-text';
import { OVERLAY_PRIMARY_BUTTON_CLASS } from '@/components/overlay/overlay-form';
import { Button } from '@/components/ui/button';
import { batchUpdateLoanPayments } from '@/lib/api/loans';
import { groupLoansByLender, listMonthPayments } from '@/lib/finance/loans-overview';
import { formatCurrency } from '@/lib/utils';

/** Everything due up to the end of the month, lender by lender. */
export const MonthPayForm = ({ external }: { external: boolean }) => {
  const { loans, lenders, fundingWallets, context, todayYmd, finish } = useLoanDialogs();
  const { submitting, error, submit } = useDialogSubmit();
  const [excluded, setExcluded] = useState<ReadonlySet<string>>(new Set());
  const rows = useMemo(
    () =>
      listMonthPayments(groupLoansByLender(lenders, loans, 'ACTIVE', todayYmd), todayYmd),
    [lenders, loans, todayYmd],
  );
  const everyLoanHasWallet = rows.every((row) =>
    row.installments.every((item) =>
      fundingWallets.some((wallet) => wallet.id === item.walletId),
    ),
  );
  const [draft, updateDraft] = usePayDraft(
    everyLoanHasWallet ? EACH_LOAN_WALLET : '',
    external,
  );

  const selected = rows.filter((row) => !excluded.has(row.group.key));
  const installments = selected.flatMap((row) => row.installments);
  const amount = Math.round(selected.reduce((sum, row) => sum + row.amount, 0) * 100) / 100;
  const each = draft.walletId === EACH_LOAN_WALLET;

  const warning = (() => {
    if (!each) return shortWalletText(fundingWallets, draft, amount);
    const byWallet = new Map<number, number>();
    for (const item of installments) {
      if (item.walletId == null) continue;
      byWallet.set(item.walletId, (byWallet.get(item.walletId) ?? 0) + item.amount);
    }
    for (const [walletId, debit] of byWallet) {
      const text = shortWalletText(
        fundingWallets,
        { walletId: String(walletId), external: draft.external },
        debit,
      );
      if (text) return text;
    }
    return null;
  })();
  const needsWallet = !draft.external && !draft.walletId;
  const ready = installments.length > 0 && !warning && !needsWallet;

  const handleSubmit = () =>
    submit(async () => {
      await batchUpdateLoanPayments(
        {
          paymentIds: installments.map((item) => item.id),
          action: draft.external ? 'MARK_PAID_EXTERNAL' : 'MARK_PAID',
          paidAt: draft.paidAt,
          sourceWalletId: draft.external || each ? undefined : Number(draft.walletId),
          note: draft.note.trim() || undefined,
        },
        context,
      );
      await finish('Pagos del mes registrados');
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
      <DialogAmount amount={amount}>
        {plural(selected.length, 'prestamista', 'prestamistas')}, sin lo de tu nómina
      </DialogAmount>
      <ul className="flex flex-col gap-2" aria-label="Prestamistas de este mes">
        {rows.map(({ group, installments: items, amount: rowAmount, hasOverdue }) => (
          <li key={group.key} className={CHECK_CARD_CLASS}>
            <CheckRow
              checked={!excluded.has(group.key)}
              onChange={(checked) => {
                const next = new Set(excluded);
                if (checked) next.delete(group.key);
                else next.add(group.key);
                setExcluded(next);
              }}
              leading={<LenderLogo name={group.name} providerIconKey={group.providerIconKey} />}
              title={group.name}
              detail={`${plural(items.length, 'cuota', 'cuotas')}${
                hasOverdue ? ', con lo vencido' : ''
              }`}
              trailing={formatCurrency(rowAmount)}
            />
          </li>
        ))}
      </ul>
      <PayFields
        draft={draft}
        onChange={updateDraft}
        wallets={fundingWallets}
        eachLoanOption={everyLoanHasWallet}
      />
      {error ?? warning ? <ErrorBanner>{error ?? warning}</ErrorBanner> : null}
      <Button
        type="submit"
        className={OVERLAY_PRIMARY_BUTTON_CLASS}
        disabled={submitting || !ready}
      >
        {submitting
          ? 'Guardando…'
          : installments.length === 0
            ? 'Elige a quién pagar'
            : needsWallet
              ? 'Elige una billetera'
              : `${draft.external ? 'Marcar como pagado' : 'Pagar'} ${formatCurrency(amount)}`}
      </Button>
    </form>
  );
};

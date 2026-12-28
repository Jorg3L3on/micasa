'use client';

import { useState } from 'react';
import { ErrorBanner } from '@/components/error-banner';
import {
  DialogIdentity,
  PayFields,
  sharedWalletId,
  shortWalletText,
  usePayDraft,
} from '@/components/loans/dialogs/loan-dialog-kit';
import {
  useDialogSubmit,
  useLoanDialogs,
} from '@/components/loans/dialogs/loan-dialogs-context';
import { CARD_BUTTON_CLASS, CARD_DIVIDER_CLASS, MONEY_CLASS } from '@/components/loans/loan-look';
import { plural } from '@/components/loans/loan-text';
import { PANEL_INSET_CLASS } from '@/components/monthly/monthly-panel-shell';
import {
  AmountRow,
  OVERLAY_GROUPED_CARD_CLASS,
  OVERLAY_PRIMARY_BUTTON_CLASS,
  OverlayHint,
} from '@/components/overlay/overlay-form';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { CurrencyInput } from '@/components/ui/currency-input';
import { payoffLender } from '@/lib/api/lenders';
import { formatMonthYear } from '@/lib/calendar-dates';
import { getLoanEndYmd } from '@/lib/finance/loan-list-summary';
import { estimateLoanPayoff, getPayoffOutcome } from '@/lib/finance/loan-payoff-estimate';
import { isPayrollLoan } from '@/lib/finance/loans-overview';
import { AURA_TONE_HEX } from '@/lib/ui/aura-palette';
import { cn, formatCurrency } from '@/lib/utils';
import type { LenderListItem } from '@/types/lenders';

const roundMoney = (value: number): number => Math.round(value * 100) / 100;

const CompareRow = ({
  label,
  value,
  widthPct,
  detail,
  highlighted,
}: {
  label: string;
  value: string;
  widthPct: number;
  detail?: string;
  highlighted?: boolean;
}) => (
  <div>
    <div className="flex items-baseline justify-between gap-3 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <span className={cn('font-semibold', MONEY_CLASS)}>{value}</span>
    </div>
    <div
      aria-hidden
      className={cn(
        'mt-1.5 h-2 rounded-full transition-[width] duration-300 ease-(--ease-out-soft) motion-reduce:transition-none',
        !highlighted && 'bg-muted-foreground/55',
      )}
      style={{
        width: `${widthPct}%`,
        ...(highlighted
          ? {
              backgroundImage: `linear-gradient(90deg, ${AURA_TONE_HEX.primary}, ${AURA_TONE_HEX.violet})`,
            }
          : {}),
      }}
    />
    {detail ? (
      <p className="mt-1.5 text-xs text-muted-foreground tabular-nums">{detail}</p>
    ) : null}
  </div>
);

/** Closes one or several loans for what the lender asks today. */
export const PayoffForm = ({
  lender,
  loanId,
}: {
  lender: LenderListItem;
  loanId?: number;
}) => {
  const { loans: allLoans, fundingWallets, context, refresh, replace } = useLoanDialogs();
  const { submitting, error, submit } = useDialogSubmit();
  // Kept while the dialog is open: after paying, the loans are no longer active.
  const [loans] = useState(() =>
    lender.loans.filter(
      (loan) =>
        loan.status === 'ACTIVE' &&
        loan.remainingAmount > 0 &&
        (loanId == null || loan.id === loanId),
    ),
  );
  const single = loans.length === 1 ? loans[0]! : null;
  const [amounts, setAmounts] = useState<Record<number, number>>({});
  const [picked, setPicked] = useState<ReadonlySet<number>>(
    () => new Set(single ? [single.id] : []),
  );
  const [draft, updateDraft] = usePayDraft(sharedWalletId(loans, fundingWallets));

  const chosen = loans.filter((loan) => picked.has(loan.id));
  const estimates = new Map(loans.map((loan) => [loan.id, estimateLoanPayoff(loan)]));
  const remaining = roundMoney(chosen.reduce((sum, loan) => sum + loan.remainingAmount, 0));
  const estimated = roundMoney(
    chosen.reduce((sum, loan) => sum + estimates.get(loan.id)!.payoff, 0),
  );
  const paying = roundMoney(chosen.reduce((sum, loan) => sum + (amounts[loan.id] ?? 0), 0));
  const complete = chosen.length > 0 && chosen.every((loan) => (amounts[loan.id] ?? 0) > 0);
  const noInterest = chosen.length > 0 && chosen.every((loan) => !estimates.get(loan.id)!.hasInterest);
  const today = complete ? paying : estimated;
  const savings = roundMoney(remaining - today);
  const installmentCount = chosen.reduce((sum, loan) => sum + loan.remainingPayments, 0);
  const endYmd = chosen
    .map(getLoanEndYmd)
    .reduce<string | null>((last, end) => (end && (!last || end > last) ? end : last), null);
  const longest = Math.max(remaining, today, 1);

  const warning = complete ? shortWalletText(fundingWallets, draft, paying) : null;
  const needsWallet = !draft.external && !draft.walletId;
  const ready = complete && !warning && !needsWallet;

  const setAmount = (id: number, amount: number) => {
    setAmounts((current) => ({ ...current, [id]: amount }));
    if (amount > 0) setPicked((current) => new Set(current).add(id));
  };

  const handleUseEstimate = () =>
    setAmounts((current) => ({
      ...current,
      ...Object.fromEntries(chosen.map((loan) => [loan.id, estimates.get(loan.id)!.payoff])),
    }));

  const handleSubmit = () =>
    submit(async () => {
      const outcome = getPayoffOutcome(
        allLoans.filter((loan) => loan.status === 'ACTIVE'),
        picked,
        paying,
      );
      const { payment } = await payoffLender(
        lender.id,
        {
          mode: draft.external ? 'EXTERNAL' : 'WALLET',
          paidAt: draft.paidAt,
          sourceWalletId: draft.external ? null : Number(draft.walletId),
          note: draft.note.trim() || null,
          loans: chosen.map((loan) => ({ loanId: loan.id, amount: amounts[loan.id]! })),
        },
        context,
      );
      replace({
        kind: 'payoffDone',
        lenderId: lender.id,
        lenderPaymentId: payment.id,
        outcome,
      });
      await refresh();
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
      <DialogIdentity
        name={single?.name ?? lender.name}
        subtitle={single ? lender.name : 'Elige qué préstamos cierras'}
        lenderName={lender.name}
        providerIconKey={lender.providerIconKey}
      />
      <p className="text-sm">¿Cuánto te pide {lender.name} para liquidar hoy?</p>

      {single ? (
        <div className={OVERLAY_GROUPED_CARD_CLASS}>
          <AmountRow
            label="Monto para liquidar"
            value={amounts[single.id] ?? 0}
            onChange={(amount) => setAmount(single.id, amount)}
            grouped
          />
        </div>
      ) : (
        <ul className={OVERLAY_GROUPED_CARD_CLASS} aria-label="Préstamos por liquidar">
          {loans.map((loan) => (
            <li key={loan.id} className="flex min-h-[3.75rem] items-center gap-3 px-3.5 py-2">
              <label className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-3">
                <Checkbox
                  checked={picked.has(loan.id)}
                  onCheckedChange={(value) => {
                    const next = new Set(picked);
                    if (value === true) next.add(loan.id);
                    else next.delete(loan.id);
                    setPicked(next);
                  }}
                  aria-label={`Liquidar ${loan.name}`}
                />
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">{loan.name}</span>
                  <span className="mt-0.5 block text-xs text-muted-foreground tabular-nums">
                    Faltan {formatCurrency(loan.remainingAmount)}
                  </span>
                </span>
              </label>
              <span className="flex w-28 shrink-0">
                <CurrencyInput
                  hideSymbol
                  grouped
                  value={amounts[loan.id] ?? 0}
                  onChange={(amount) => setAmount(loan.id, amount)}
                  placeholder="0.00"
                  aria-label={`Monto para liquidar ${loan.name}`}
                  className="h-11 rounded-xl text-right font-sans font-semibold tabular-nums"
                />
              </span>
            </li>
          ))}
        </ul>
      )}

      {chosen.length > 0 && !complete ? (
        <button
          type="button"
          onClick={handleUseEstimate}
          className={cn(CARD_BUTTON_CLASS, 'self-center rounded-full tabular-nums')}
        >
          {noInterest ? 'Usar lo que falta' : 'Usar el cálculo de MiCasa'}:{' '}
          {formatCurrency(estimated)}
        </button>
      ) : null}

      {chosen.length > 0 ? (
        <div className={cn(PANEL_INSET_CLASS, 'space-y-3 px-3.5 py-3')}>
          <CompareRow
            label="Si sigues pagando"
            value={formatCurrency(remaining)}
            widthPct={Math.round((remaining / longest) * 100)}
            detail={`${plural(installmentCount, 'cuota', 'cuotas')}${
              endYmd ? `, hasta ${formatMonthYear(endYmd)}` : ''
            }`}
          />
          <CompareRow
            label="Si liquidas hoy"
            value={`${complete || noInterest ? '' : 'cerca de '}${formatCurrency(today)}`}
            widthPct={Math.max(4, Math.round((today / longest) * 100))}
            highlighted
          />
          <p
            aria-live="polite"
            className={cn(
              'flex items-baseline justify-between gap-3 border-t pt-3 text-sm',
              CARD_DIVIDER_CLASS,
            )}
          >
            <span>
              {savings < 0
                ? 'Pagarías de más'
                : complete || noInterest
                  ? 'Te ahorras'
                  : 'Te ahorrarías cerca de'}
            </span>
            <span
              className={cn(
                'text-2xl font-bold',
                MONEY_CLASS,
                savings > 0 && 'text-status-success',
                savings < 0 && 'text-status-pending',
              )}
            >
              {formatCurrency(Math.abs(savings))}
            </span>
          </p>
        </div>
      ) : null}
      {noInterest && !complete ? (
        <OverlayHint>
          No tienes intereses registrados aquí. Si {lender.name} te pide menos, escríbelo arriba y
          verás cuánto ahorras.
        </OverlayHint>
      ) : null}

      <PayFields draft={draft} onChange={updateDraft} wallets={fundingWallets} />
      {chosen.some(isPayrollLoan) ? (
        <OverlayHint>
          Se descuenta de tu nómina. Puede llegarte un descuento más mientras registran la
          liquidación.
        </OverlayHint>
      ) : null}

      {error ?? warning ? <ErrorBanner>{error ?? warning}</ErrorBanner> : null}
      <Button
        type="submit"
        className={OVERLAY_PRIMARY_BUTTON_CLASS}
        disabled={submitting || !ready}
      >
        {submitting
          ? 'Guardando…'
          : chosen.length === 0
            ? 'Elige un préstamo'
            : !complete
              ? 'Escribe el monto'
              : needsWallet
                ? 'Elige una billetera'
                : `${draft.external ? 'Registrar liquidación de' : 'Liquidar por'} ${formatCurrency(paying)}`}
      </Button>
      <p className="text-center text-xs text-muted-foreground tabular-nums">
        {installmentCount === 0
          ? 'Elige uno o varios préstamos.'
          : installmentCount === 1
            ? 'Se cierra la cuota que falta. Lo puedes deshacer.'
            : `Se cierran las ${installmentCount} cuotas que faltan. Lo puedes deshacer.`}
      </p>
    </form>
  );
};

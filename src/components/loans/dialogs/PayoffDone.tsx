'use client';

import { Check } from 'lucide-react';
import { ErrorBanner } from '@/components/error-banner';
import { FactRow } from '@/components/loans/dialogs/loan-dialog-kit';
import {
  useDialogSubmit,
  useLoanDialogs,
} from '@/components/loans/dialogs/loan-dialogs-context';
import { CARD_BUTTON_CLASS, MONEY_CLASS } from '@/components/loans/loan-look';
import { monthYearLong } from '@/components/loans/loan-text';
import {
  OVERLAY_GROUPED_CARD_CLASS,
  OVERLAY_PRIMARY_BUTTON_CLASS,
} from '@/components/overlay/overlay-form';
import { Button } from '@/components/ui/button';
import { undoLenderPayment } from '@/lib/api/lenders';
import type { PayoffOutcome } from '@/lib/finance/loan-payoff-estimate';
import { cn, formatCurrency } from '@/lib/utils';
import type { LenderListItem } from '@/types/lenders';

/** What the person gained by closing the loan, with a way back. */
export const PayoffDone = ({
  lender,
  lenderPaymentId,
  outcome,
}: {
  lender: LenderListItem;
  lenderPaymentId: number;
  outcome: PayoffOutcome;
}) => {
  const { context, close, finish } = useLoanDialogs();
  const { submitting, error, submit } = useDialogSubmit();
  const { loanNames, paid, saved, monthlyLess, remaining, endBefore, endAfter } = outcome;
  const endMoved = endBefore && endAfter && endBefore.slice(0, 7) !== endAfter.slice(0, 7);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col items-center pt-2 text-center">
        <span className="grid size-16 place-items-center rounded-full border border-status-success/50 bg-status-success/15 text-status-success">
          <Check aria-hidden className="size-7" />
        </span>
        <p className="mt-4 text-xl font-semibold text-balance">
          Liquidaste {loanNames.length === 1 ? loanNames[0] : `${loanNames.length} préstamos`}
        </p>
        {outcome.lenderCleared ? (
          <p className="mt-1.5 text-sm text-muted-foreground">
            Ya no le debes nada a {lender.name}.
          </p>
        ) : null}
        {saved > 1 ? (
          <>
            <p className="mt-4 text-sm text-muted-foreground">Te ahorraste</p>
            <p className={cn('text-4xl font-bold text-status-success', MONEY_CLASS)}>
              {formatCurrency(saved)}
            </p>
          </>
        ) : null}
      </div>
      <dl className={cn(OVERLAY_GROUPED_CARD_CLASS, 'mt-1')}>
        <FactRow label="Pagaste">{formatCurrency(paid)}</FactRow>
        <FactRow label="Cada mes pagas">{formatCurrency(monthlyLess)} menos</FactRow>
        <FactRow label="Te falta en total">{formatCurrency(remaining)}</FactRow>
        <FactRow label="Terminas en">
          {endAfter ? monthYearLong(endAfter) : 'Ya terminaste'}
          {endMoved ? (
            <span className="block text-xs font-normal text-muted-foreground">
              Antes: {monthYearLong(endBefore)}
            </span>
          ) : null}
        </FactRow>
      </dl>
      {error ? <ErrorBanner>{error}</ErrorBanner> : null}
      <Button
        type="button"
        className={OVERLAY_PRIMARY_BUTTON_CLASS}
        disabled={submitting}
        onClick={close}
      >
        Listo
      </Button>
      <button
        type="button"
        disabled={submitting}
        className={cn(CARD_BUTTON_CLASS, 'w-full rounded-xl')}
        onClick={() =>
          void submit(async () => {
            await undoLenderPayment(lender.id, lenderPaymentId, context);
            await finish('La liquidación se deshizo');
          })
        }
      >
        {submitting ? 'Deshaciendo…' : 'Deshacer'}
      </button>
    </div>
  );
};

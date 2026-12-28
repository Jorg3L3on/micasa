'use client';

import { useId, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import {
  CARD_DIVIDER_CLASS,
  FoldChevron,
  Foldable,
  LenderLogo,
  ROW_BUTTON_CLASS,
} from '@/components/loans/loan-look';
import { contractCountText, plural } from '@/components/loans/loan-text';
import { MONTHLY_LIQUID_PANEL_CLASS } from '@/components/monthly/monthly-panel-shell';
import { formatMonthYear } from '@/lib/calendar-dates';
import type { SettledLender } from '@/lib/finance/loans-overview';
import { cn } from '@/lib/utils';

const MAX_LOGOS = 3;

/** Lenders that no longer have anything to pay, folded in one card. */
export const SettledLendersCard = ({
  lenders,
  onOpen,
}: {
  lenders: readonly SettledLender[];
  /** Opens the payment history of that lender. */
  onOpen: (lender: SettledLender) => void;
}) => {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  if (lenders.length === 0) return null;
  return (
    <section className={cn(MONTHLY_LIQUID_PANEL_CLASS, 'overflow-hidden')}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((current) => !current)}
        className={cn(
          ROW_BUTTON_CLASS,
          'flex min-h-[3.75rem] items-center gap-2.5 rounded-[inherit] px-3 md:gap-3.5 md:px-4',
        )}
      >
        <span className="flex -space-x-2">
          {lenders.slice(0, MAX_LOGOS).map((lender) => (
            <span key={lender.key} className="rounded-full bg-card ring-2 ring-card">
              <LenderLogo name={lender.name} providerIconKey={lender.providerIconKey} />
            </span>
          ))}
        </span>
        <span className="text-section flex-1">
          {plural(lenders.length, 'prestamista liquidado', 'prestamistas liquidados')}
        </span>
        <FoldChevron open={open} />
      </button>
      <Foldable id={panelId} open={open}>
        <ul className="px-3 pb-2 md:pr-4 md:pl-[4.75rem]">
          {lenders.map((lender) => (
            <li key={lender.key} className={cn('border-t', CARD_DIVIDER_CLASS)}>
              <button
                type="button"
                disabled={lender.lenderId == null}
                onClick={() => onOpen(lender)}
                aria-label={`Ver historial de ${lender.name}`}
                className={cn(
                  ROW_BUTTON_CLASS,
                  'flex min-h-12 flex-wrap items-center justify-between gap-x-3 gap-y-0.5 rounded-md py-2',
                )}
              >
                <span className="text-sm font-semibold">{lender.name}</span>
                <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  {contractCountText(lender.loanCount)}
                  {lender.lastPaidYmd
                    ? `, último pago en ${formatMonthYear(lender.lastPaidYmd)}`
                    : null}
                  {lender.lenderId != null ? (
                    <ChevronRight aria-hidden className="size-3.5" />
                  ) : null}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </Foldable>
    </section>
  );
};

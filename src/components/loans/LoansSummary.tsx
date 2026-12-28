'use client';

import { ChevronRight } from 'lucide-react';
import {
  EyebrowDot,
  MONEY_CLASS,
  ROW_BUTTON_CLASS,
} from '@/components/loans/loan-look';
import { monthYearLong, percentText, plural } from '@/components/loans/loan-text';
import { MONTHLY_LIQUID_PANEL_CLASS } from '@/components/monthly/monthly-panel-shell';
import type {
  FortnightDue,
  LenderGroup,
  LoansTotals,
} from '@/lib/finance/loans-overview';
import { AURA_TONE_HEX } from '@/lib/ui/aura-palette';
import { fadeColor, getCardGlow, getLenderColor } from '@/lib/ui/lender-color';
import { cn, formatCurrency } from '@/lib/utils';

/** Over this share of late debt the total card turns red. */
const LATE_SHARE_ALERT = 0.25;

type LoansDebtCardProps = {
  groups: readonly LenderGroup[];
  totals: LoansTotals;
  /** The only open lender; the rest of the bar dims. */
  focusedKey: string | null;
  className?: string;
};

/** What is left to pay to everyone. The bar fills with what is already paid, split by lender. */
export const LoansDebtCard = ({
  groups,
  totals,
  focusedKey,
  className,
}: LoansDebtCardProps) => {
  const paidText = `${percentText(totals.pct)} pagado`;
  // Below half a percent the text says "0 %", so the bar stays empty too.
  const paidGroups =
    Math.round(totals.pct) > 0 ? groups.filter((group) => group.paid > 0) : [];
  const tone =
    totals.overdueAmount > totals.remaining * LATE_SHARE_ALERT
      ? AURA_TONE_HEX.destructive
      : AURA_TONE_HEX.emerald;
  return (
    <section
      data-loans-summary
      aria-label="Te falta pagar"
      className={cn(
        MONTHLY_LIQUID_PANEL_CLASS,
        'flex flex-col justify-center p-3.5 xl:px-5 xl:py-[1.125rem]',
        className,
      )}
      style={getCardGlow(tone)}
    >
      <EyebrowDot color={tone}>Te falta pagar</EyebrowDot>
      <p
        className={cn(
          'mt-1 text-[clamp(1.75rem,9.7vw,2.375rem)] leading-tight font-bold xl:mt-2 xl:text-[clamp(2.375rem,3.9vw,3.5rem)] xl:leading-[1.1]',
          MONEY_CLASS,
        )}
      >
        {formatCurrency(totals.remaining)}
      </p>
      {totals.remaining > 0 ? (
        <div
          role="img"
          aria-label={[
            paidText,
            ...paidGroups.map(
              (group) => `${group.name} ${formatCurrency(group.paid)}`,
            ),
          ].join(', ')}
          className="mt-2.5 flex h-3.5 gap-[3px] rounded-full bg-muted/40 p-[2px] ring-1 ring-inset ring-white/[0.08] xl:mt-5"
        >
          {paidGroups.map((group) => {
            const color = getLenderColor(group.name, group.providerIconKey);
            return (
              <span
                key={group.key}
                className={cn(
                  'relative min-w-1.5 basis-0 rounded-full transition-opacity duration-300 motion-reduce:transition-none',
                  focusedKey && focusedKey !== group.key && 'opacity-30',
                )}
                style={{
                  flexGrow: group.paid,
                  backgroundImage: `linear-gradient(180deg, ${color}, ${fadeColor(color, 0.7)})`,
                  boxShadow: `0 0 14px -3px ${color}`,
                }}
              >
                <span className="absolute inset-x-1 top-px h-px rounded-full bg-white/40" />
              </span>
            );
          })}
          <span className="basis-0" style={{ flexGrow: totals.remaining }} />
        </div>
      ) : null}
      <div className="mt-2.5 flex flex-wrap justify-between gap-x-4 gap-y-1 text-xs text-muted-foreground xl:mt-3">
        <span>
          {totals.endYmd ? (
            <>
              Terminas en{' '}
              <strong className="font-semibold text-foreground">
                {monthYearLong(totals.endYmd)}
              </strong>
            </>
          ) : (
            'No tienes préstamos activos'
          )}
        </span>
        {totals.total > 0 ? (
          <span className="tabular-nums">{paidText}</span>
        ) : null}
      </div>
    </section>
  );
};

/** Phone only: what is due by the end of this quincena. Opens Próximos pagos. */
export const LoansFortnightCard = ({
  due,
  onOpen,
  className,
}: {
  due: FortnightDue;
  onOpen: () => void;
  className?: string;
}) => {
  const tone =
    due.overdueCount > 0
      ? AURA_TONE_HEX.destructive
      : due.amount > 0
        ? AURA_TONE_HEX.amber
        : AURA_TONE_HEX.emerald;
  return (
    <button
      type="button"
      onClick={onOpen}
      className={cn(
        MONTHLY_LIQUID_PANEL_CLASS,
        ROW_BUTTON_CLASS,
        'flex items-center gap-3 px-3.5 py-3',
        className,
      )}
      style={getCardGlow(tone)}
    >
      <span className="min-w-0 flex-1">
        <EyebrowDot as="span" color={tone}>
          Esta quincena
        </EyebrowDot>
        <span className={cn('mt-1 block text-xl leading-tight font-bold', MONEY_CLASS)}>
          {formatCurrency(due.amount)}
        </span>
        <span className="mt-1 block text-xs text-muted-foreground">
          {due.count === 0 ? 'Nada por pagar' : plural(due.count, 'pago', 'pagos')}
          {due.overdueCount > 0 ? (
            <>
              ,{' '}
              <span className="font-medium text-destructive">
                {plural(due.overdueCount, 'vencido', 'vencidos')}
              </span>
            </>
          ) : null}
        </span>
      </span>
      <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />
    </button>
  );
};

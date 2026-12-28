'use client';

import {
  CARD_BUTTON_CLASS,
  CARD_DIVIDER_CLASS,
  EyebrowDot,
  LenderLogo,
  MONEY_CLASS,
} from '@/components/loans/loan-look';
import { nextDateText, plural, upcomingGroupTitle } from '@/components/loans/loan-text';
import { MONTHLY_LIQUID_PANEL_CLASS } from '@/components/monthly/monthly-panel-shell';
import { formatDayMonth } from '@/lib/calendar-dates';
import type { UpcomingGroup, UpcomingItem } from '@/lib/finance/loans-overview';
import { AURA_TONE_HEX } from '@/lib/ui/aura-palette';
import { getCardGlow } from '@/lib/ui/lender-color';
import { cn, formatCurrency } from '@/lib/utils';

const GROUP_TONE: Record<UpcomingGroup['kind'], string> = {
  overdue: AURA_TONE_HEX.destructive,
  current: AURA_TONE_HEX.amber,
  later: AURA_TONE_HEX.blue,
};

/** Past this many quincenas the list repeats itself. */
const MAX_GROUPS = 4;

const itemDetail = (item: UpcomingItem, late: boolean): string =>
  [
    late
      ? `${item.severalDates ? 'Desde el ' : ''}${formatDayMonth(item.date)}`
      : nextDateText(item.date, 0),
    item.payroll ? 'nómina' : null,
    item.count > 1 ? plural(item.count, 'cuota', 'cuotas') : null,
  ]
    .filter(Boolean)
    .join(' · ');

type UpcomingLoanPaymentsProps = {
  groups: readonly UpcomingGroup[];
  onPay: (lenderId: number) => void;
};

export const UpcomingLoanPayments = ({ groups, onPay }: UpcomingLoanPaymentsProps) => {
  if (groups.length === 0) {
    return (
      <p
        className={cn(
          MONTHLY_LIQUID_PANEL_CLASS,
          'px-4 py-6 text-center text-sm text-muted-foreground',
        )}
      >
        No tienes pagos por hacer.
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-2.5">
      {groups.slice(0, MAX_GROUPS).map((group) => (
        <section
          key={group.key}
          className={cn(
            MONTHLY_LIQUID_PANEL_CLASS,
            'px-3 pt-3 pb-0.5 xl:px-4 xl:pt-3.5 xl:pb-1',
          )}
          style={getCardGlow(group.kind === 'later' ? null : GROUP_TONE[group.kind])}
        >
          <div className="flex items-center justify-between gap-3 pb-2.5">
            <EyebrowDot as="h3" color={GROUP_TONE[group.kind]}>
              {upcomingGroupTitle(group)}
            </EyebrowDot>
            <span
              className={cn(
                'text-lg leading-tight font-bold',
                MONEY_CLASS,
                group.kind === 'overdue' && 'text-destructive',
              )}
            >
              {formatCurrency(group.total)}
            </span>
          </div>
          <ul>
            {group.items.map((item) => (
              <li
                key={item.key}
                className={cn(
                  'flex min-h-14 items-center gap-2.5 border-t py-1',
                  CARD_DIVIDER_CLASS,
                )}
              >
                <LenderLogo name={item.name} providerIconKey={item.providerIconKey} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold">{item.name}</p>
                  <p className="mt-0.5 text-xs text-muted-foreground tabular-nums">
                    {itemDetail(item, group.kind === 'overdue')}
                  </p>
                </div>
                {item.payable && item.lenderId != null ? (
                  <button
                    type="button"
                    aria-label={`Pagar a ${item.name}`}
                    className="group grid min-h-11 shrink-0 place-items-center rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                    onClick={() => onPay(item.lenderId!)}
                  >
                    <span className={cn(CARD_BUTTON_CLASS, 'min-h-8 px-3')}>Pagar</span>
                  </button>
                ) : null}
                <span
                  className={cn(
                    'min-w-[4.75rem] shrink-0 text-right text-sm font-semibold',
                    MONEY_CLASS,
                  )}
                >
                  {formatCurrency(item.amount)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
};

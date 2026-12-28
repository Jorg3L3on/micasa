'use client';

import { CalendarClock, Check, Landmark } from 'lucide-react';
import { GlassInset } from '@/components/glass/GlassInset';
import { KpiTile } from '@/components/glass/KpiTile';
import { formatShortMonthLabel } from '@/components/wallets/liquidity/liquidity-personalization';
import { formatDisplayDate } from '@/lib/calendar-dates';
import { cn } from '@/lib/utils';
import type { LiquidityPanelEvent, LiquidityPanelMonth } from '@/lib/finance/liquidity-panel-view';
import type { MonthDebtItem } from '@/lib/finance/liquidity-month-debt-items';

const countLabel = (count: number, singular: string, plural: string): string =>
  `${count} ${count === 1 ? singular : plural}`;

/** Whole pesos for the legend and change chip; the tile amount keeps cents. */
const WHOLE_PESOS = new Intl.NumberFormat('es-MX', {
  style: 'currency',
  currency: 'MXN',
  maximumFractionDigits: 0,
});
const formatWholePesos = (value: number): string => WHOLE_PESOS.format(Math.round(value));

/** Cards and compras a meses share a tone; loans have their own. */
const SPLIT_TONES = [
  { key: 'cards', label: 'Tarjetas', fill: 'bg-status-info' },
  { key: 'loans', label: 'Préstamos', fill: 'bg-status-pending' },
] as const;

type SplitKey = (typeof SPLIT_TONES)[number]['key'];

const splitBy = (
  items: readonly MonthDebtItem[],
  value: (item: MonthDebtItem) => number,
): Record<SplitKey, number> =>
  items.reduce<Record<SplitKey, number>>(
    (acc, item) => {
      const key: SplitKey = item.kind === 'loan' ? 'loans' : 'cards';
      acc[key] += Math.max(0, value(item));
      return acc;
    },
    { cards: 0, loans: 0 },
  );

/** Stacked bar plus a two-row legend; rows with $0 are hidden. */
const SplitBreakdown = ({ split }: { split: Record<SplitKey, number> }) => {
  const total = split.cards + split.loans;
  const rows = SPLIT_TONES.filter((tone) => split[tone.key] > 0.004);
  if (rows.length === 0) return null;

  return (
    <div className="mt-2.5 space-y-2">
      <div className="flex h-1.5 w-full gap-0.5 overflow-hidden rounded-full bg-muted" aria-hidden>
        {rows.map((tone) => (
          <span
            key={tone.key}
            className={cn('h-full rounded-full', tone.fill)}
            style={{ width: `${(split[tone.key] / total) * 100}%` }}
          />
        ))}
      </div>
      <dl className="space-y-1">
        {rows.map((tone) => (
          <div key={tone.key} className="flex flex-wrap items-center justify-between gap-x-2 text-caption">
            <dt className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
              <span className={cn('size-1.5 shrink-0 rounded-full', tone.fill)} aria-hidden />
              <span className="truncate">{tone.label}</span>
            </dt>
            <dd className="font-medium tabular-nums text-foreground">{formatWholePesos(split[tone.key])}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
};

type LiquidityMonthMetricsProps = {
  month: LiquidityPanelMonth;
  /** Debts of `month`. */
  debtItems: readonly MonthDebtItem[];
  /** Month before, for the "vs" change on Adeudo al cierre. */
  previousMonth?: LiquidityPanelMonth | null;
};

/** Pagos del mes + Adeudo al cierre: amount, cards vs loans split, and one line of context. */
export const LiquidityMonthMetrics = ({
  month,
  debtItems,
  previousMonth,
}: LiquidityMonthMetricsProps) => {
  const outstandingTotal = month.outstanding_debt_total ?? 0;
  const paying = debtItems.filter((item) => (item.payment_amount ?? 0) > 0);
  const outstandingCount = debtItems.filter((item) => item.amount > 0).length;
  const nextDue = paying
    .map((item) => item.due_date)
    .filter((date): date is string => Boolean(date))
    .sort()[0];

  const previousOutstanding = previousMonth?.outstanding_debt_total ?? null;
  const delta = previousOutstanding == null ? 0 : outstandingTotal - previousOutstanding;
  const previousLabel = previousMonth ? formatShortMonthLabel(previousMonth.month_key) : '';
  const isDebtFree = outstandingTotal <= 0.004;

  return (
    <div
      className="grid grid-cols-1 gap-3 min-[360px]:grid-cols-2 sm:gap-4"
      role="group"
      aria-label="Deudas del mes"
    >
      <KpiTile
        inCard
        label="Pagos del mes"
        icon={CalendarClock}
        tone="expense"
        amount={month.payments_total}
        subtitle={
          paying.length > 0
            ? `${countLabel(paying.length, 'pago', 'pagos')}${nextDue ? ` · el primero ${formatDisplayDate(nextDue)}` : ''}`
            : 'Sin pagos de deudas'
        }
      >
        <SplitBreakdown split={splitBy(debtItems, (item) => item.payment_amount ?? 0)} />
      </KpiTile>
      <KpiTile
        inCard
        label="Adeudo al cierre"
        icon={isDebtFree ? Check : Landmark}
        tone={isDebtFree ? 'success' : 'pending'}
        amount={outstandingTotal}
        subtitle={
          Math.abs(delta) >= 0.005 ? (
            <span
              className={cn(
                'font-semibold tabular-nums',
                delta < 0 ? 'text-status-success' : 'text-status-expense',
              )}
            >
              {`${formatWholePesos(Math.abs(delta))} ${delta < 0 ? 'menos' : 'más'} que ${previousLabel}`}
            </span>
          ) : isDebtFree ? (
            'Sin deudas al cierre'
          ) : (
            countLabel(outstandingCount, 'cuenta con saldo', 'cuentas con saldo')
          )
        }
      >
        <SplitBreakdown split={splitBy(debtItems, (item) => item.amount)} />
      </KpiTile>
    </div>
  );
};

/** Loan payoffs carry loan_id, MSI purchases expense_id, installment plans installment_plan_id. */
const projectionEventKey = (event: LiquidityPanelEvent, index: number): string => {
  const id = event.loan_id ?? event.expense_id ?? event.installment_plan_id ?? `i${index}`;
  return `${event.event_type}-${id}-${event.event_date}`;
};

/** Payoff milestones of the month ("Terminas de pagar …"), inside the month card. */
export const LiquidityMonthEvents = ({ events }: { events: LiquidityPanelEvent[] }) => {
  if (events.length === 0) return null;

  return (
    <GlassInset as="ul" className="divide-y divide-border/40 p-0" aria-label="Buenas noticias del mes">
      {events.map((event, index) => (
        <li key={projectionEventKey(event, index)} className="flex items-start gap-3 px-3 py-2.5">
          <span
            className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-status-success-soft text-status-success"
            aria-hidden
          >
            <Check className="size-3" />
          </span>
          <span className="min-w-0">
            <span className="block break-words text-sm font-semibold text-foreground">{event.title}</span>
            <span className="block text-caption text-muted-foreground">{event.subtitle}</span>
          </span>
        </li>
      ))}
    </GlassInset>
  );
};

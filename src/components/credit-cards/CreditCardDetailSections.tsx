'use client';

import { useId, useMemo, useState } from 'react';
import { CalendarClock, ChevronDown, CreditCard, Receipt, ShoppingBag } from 'lucide-react';
import { GlassCard } from '@/components/glass/GlassCard';
import { StatusChip, type ChipTone } from '@/components/glass/StatusChip';
import { Button } from '@/components/ui/button';
import { SegmentedControl, type SegmentedOption } from '@/components/segmented-control';
import { DETAIL_TAB_BAR_PROPS } from '@/components/credit-cards/credit-card-segmented-tabs';
import { formatDisplayDayMonth } from '@/lib/calendar-dates';
import { canAdvanceToNextCreditCardCycle } from '@/lib/finance/credit-card-cycle-types';
import { getProviderCardStyle } from '@/lib/provider-card-style';
import { cn, formatCurrency, formatDate } from '@/lib/utils';
import { Money } from '@/components/money';
import { DetailPeriodNav } from '@/components/wallets/DetailPeriodNav';
import { WalletFaceArt } from '@/components/wallets/WalletFaceArt';
import { WalletProviderIcon } from '@/components/wallets/WalletProviderIcon';
import type {
  CreditCardListItem,
  CreditCardStatementPurchaseItem,
  CreditCardStatementResponse,
} from '@/types/catalog';

/** "21 dic – 20 ene 2027": the year is said once, on the closing day. */
const formatCycleRange = (start: string, end: string) =>
  `${formatDisplayDayMonth(start)} – ${formatDate(end)}`;

export const CreditCardDetailTabsList = ({
  options,
}: {
  options: readonly SegmentedOption[];
}) => (
  <SegmentedControl
    {...DETAIL_TAB_BAR_PROPS}
    ariaLabel="Secciones de la tarjeta"
    options={options}
  />
);

const CATEGORY_BAR_COLORS = [
  'bg-chart-1',
  'bg-chart-2',
  'bg-chart-3',
  'bg-chart-4',
  'bg-chart-5',
] as const;

/** Categories with their own row; the others add up in "Otras". */
const CATEGORY_ROWS = 4;

type CycleSpendingBarProps = {
  items: CreditCardStatementPurchaseItem[];
  total: number;
};

export const CreditCardCycleSpendingBar = ({ items, total }: CycleSpendingBarProps) => {
  const { segments, categoryCount } = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of items) {
      map.set(item.category, (map.get(item.category) ?? 0) + Number(item.amount));
    }
    const sorted = Array.from(map.entries()).sort(([, a], [, b]) => b - a);
    // "Otras" only when it gathers at least two categories.
    const own = sorted.length > CATEGORY_ROWS + 1 ? CATEGORY_ROWS : sorted.length;
    const rest = sorted.slice(own).reduce((sum, [, amount]) => sum + amount, 0);
    const rows = sorted.slice(0, own);
    if (sorted.length > own) rows.push(['Otras', rest]);
    return {
      categoryCount: sorted.length,
      segments: rows.map(([category, amount], index) => ({
        category,
        amount,
        color: CATEGORY_BAR_COLORS[index % CATEGORY_BAR_COLORS.length],
        pct: total > 0 ? (amount / total) * 100 : 0,
      })),
    };
  }, [items, total]);

  if (total <= 0 && items.length === 0) {
    return null;
  }

  return (
    <GlassCard
      icon={ShoppingBag}
      title="Compras del ciclo"
      subtitle={
        categoryCount > 0
          ? `${categoryCount} categoría${categoryCount === 1 ? '' : 's'}`
          : undefined
      }
      actions={<Money value={total} tone="neutral" className="pt-0.5 text-base font-bold" />}
    >
      <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-muted/50" aria-hidden>
        {segments.map(({ category, pct, color }) => (
          <div
            key={category}
            className={cn('h-full', color)}
            style={{ width: `${Math.max(pct, 2)}%` }}
          />
        ))}
      </div>
      <ul className="mt-3 grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
        {segments.map(({ category, amount, color }) => (
          <li key={category} className="flex min-w-0 items-center gap-2 text-xs">
            <span className={cn('size-2 shrink-0 rounded-full', color)} aria-hidden />
            <span className="min-w-0 flex-1 truncate text-muted-foreground" title={category}>
              {category}
            </span>
            <Money value={amount} tone="neutral" className="text-xs" />
          </li>
        ))}
      </ul>
    </GlassCard>
  );
};

type VisualHeroProps = {
  card: CreditCardListItem;
  /** When null/undefined, hero uses list-card amounts so morph isn't blocked. */
  statement?: CreditCardStatementResponse | null;
  utilizationPct: number | null;
  isCurrentCycle?: boolean;
};

export const CreditCardVisualHero = ({
  card,
  statement,
  utilizationPct,
  isCurrentCycle = true,
}: VisualHeroProps) => {
  const cardStyle = useMemo(
    () => getProviderCardStyle(card.provider_icon_key, card.type, 'wow'),
    [card.provider_icon_key, card.type],
  );

  const outstandingBalance = statement?.outstanding_balance ?? card.amount;
  const availableCredit =
    statement?.available_credit ?? card.available_credit ?? null;
  const limit =
    statement?.credit_limit ??
    card.temporary_credit_limit ??
    card.credit_limit ??
    0;

  return (
    <div
      className={cn(
        'relative mx-auto w-full max-w-md lg:max-w-lg transition-opacity',
        !isCurrentCycle && 'opacity-80',
      )}
      role="region"
      aria-label={`Tarjeta ${card.name}`}
    >
      <div
        className={cn(
          // Flex column, not h-full on the child: Safari ignores padding for
          // percentage heights inside an aspect-ratio box and clips the bottom.
          'relative flex w-full flex-col overflow-hidden rounded-face border aspect-[1.586] [container-type:inline-size] p-4 text-white shadow-xl ring-1 ring-inset ring-white/10 sm:p-5',
          !cardStyle &&
            'border-border bg-linear-to-br from-foreground to-background',
        )}
        style={cardStyle}
      >
        <WalletFaceArt />

        <div className="relative flex min-h-0 flex-1 flex-col justify-between gap-2">
          <div className="flex items-start justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              {card.provider_icon_key ? (
                <WalletProviderIcon
                  providerIconKey={card.provider_icon_key}
                  className="h-8 w-8 shrink-0 rounded-lg border border-white/25 bg-white/15 shadow-sm ring-1 ring-white/10"
                  iconClassName="h-4 w-4" data-icon="inline-start" />
              ) : (
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/25 bg-white/15">
                  <CreditCard className="h-4 w-4" aria-hidden data-icon="inline-start" />
                </span>
              )}
              <div className="min-w-0">
                <p
                  className="truncate text-sm font-semibold leading-tight opacity-95"
                  title={card.name}
                >
                  {card.name}
                </p>
                <p className="eyebrow opacity-60">
                  Corte {card.cutoff_day} · Pago {card.due_day}
                </p>
              </div>
            </div>
          </div>

          <div className="space-y-3">
            <div>
              <p className="eyebrow opacity-70">
                Deuda total
              </p>
              <p className="text-[clamp(1.5rem,9cqw,2.25rem)] font-bold font-sans tabular-nums leading-snug tracking-tight">
                {formatCurrency(outstandingBalance)}
              </p>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs opacity-90">
              <div>
                <p className="eyebrow opacity-70">
                  Disponible
                </p>
                <p className="font-sans text-sm font-semibold tabular-nums leading-snug">
                  {availableCredit == null
                    ? 'Sin línea'
                    : formatCurrency(availableCredit)}
                </p>
              </div>
              {limit > 0 ? (
                <div className="text-right">
                  <p className="eyebrow opacity-70">
                    Límite
                  </p>
                  <p className="font-sans text-sm font-semibold tabular-nums leading-snug">
                    {formatCurrency(limit)}
                  </p>
                </div>
              ) : null}
            </div>

            {utilizationPct != null && limit > 0 ? (
              <div className="space-y-1">
                <div className="flex items-baseline justify-between gap-x-2 text-caption leading-snug opacity-70">
                  <span className="shrink-0 whitespace-normal">Utilización</span>
                  <span className="font-sans tabular-nums">
                    {utilizationPct > 100 ? 'Excedido · ' : ''}
                    {utilizationPct}%
                  </span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/20">
                  <div
                    className="h-full rounded-full bg-white/85 transition-all"
                    style={{ width: `${Math.min(100, utilizationPct)}%` }}
                  />
                </div>
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
};

type DuePaymentStripProps = {
  statement: CreditCardStatementResponse;
  daysUntilDue: number;
  onCapture?: () => void;
  onClearDeclaration?: () => void;
};

/** Days before the due date when the chip turns to "pending". */
const DUE_SOON_DAYS = 5;

const dueStatus = (
  statement: CreditCardStatementResponse,
  daysUntilDue: number,
): { tone: ChipTone; chip: string; note: string } => {
  const date = formatDate(statement.statement_due_date);
  if (statement.period_obligation?.confidence === 'missing') {
    return { tone: 'pending', chip: 'Sin capturar', note: `Falta el pago del corte · vence ${date}` };
  }
  if (statement.declared_zero === true) {
    return { tone: 'success', chip: 'Sin cargo', note: 'Este ciclo es $0' };
  }
  if (statement.next_due_payment <= 0) {
    return { tone: 'success', chip: 'Al corriente', note: 'Sin pago pendiente' };
  }
  if (daysUntilDue < 0) {
    const days = Math.abs(daysUntilDue);
    return {
      tone: 'overdue',
      chip: 'Vencido',
      note: `Venció el ${date}, hace ${days} día${days === 1 ? '' : 's'}`,
    };
  }
  if (daysUntilDue === 0) return { tone: 'pending', chip: 'Vence hoy', note: `Vence ${date}` };
  return {
    tone: daysUntilDue <= DUE_SOON_DAYS ? 'pending' : 'neutral',
    chip: `En ${daysUntilDue} día${daysUntilDue === 1 ? '' : 's'}`,
    note: `Vence ${date}`,
  };
};

export const CreditCardDuePaymentStrip = ({
  statement,
  daysUntilDue,
  onCapture,
  onClearDeclaration,
}: DuePaymentStripProps) => {
  const isMissingCorte = statement.period_obligation?.confidence === 'missing';
  const { tone, chip, note } = dueStatus(statement, daysUntilDue);
  const action = isMissingCorte
    ? onCapture
      ? { label: 'Capturar', onClick: onCapture }
      : null
    : statement.declared_zero === true && onClearDeclaration
      ? { label: 'Quitar declaración', onClick: onClearDeclaration }
      : null;

  return (
    <GlassCard
      icon={CalendarClock}
      title="Toca pagar este corte"
      subtitle="No es la deuda total ni el saldo del plan."
      actions={<StatusChip tone={tone}>{chip}</StatusChip>}
    >
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          {isMissingCorte ? (
            <p className="text-2xl font-bold text-foreground" aria-label="Sin capturar">
              —
            </p>
          ) : (
            <Money value={statement.next_due_payment} size="hero" tone="neutral" />
          )}
          <p className="mt-0.5 text-xs text-muted-foreground">{note}</p>
        </div>
        {action ? (
          <Button
            type="button"
            variant="outline"
            className="h-11 max-w-full rounded-xl px-4"
            onClick={action.onClick}
          >
            {action.label}
          </Button>
        ) : null}
      </div>
    </GlassCard>
  );
};

type CycleSummaryProps = {
  statement: CreditCardStatementResponse;
  isCurrentCycle: boolean;
  onPreviousCycle: () => void;
  onNextCycle: () => void;
  onResetToToday: () => void;
};

export const CreditCardCycleSummary = ({
  statement,
  isCurrentCycle,
  onPreviousCycle,
  onNextCycle,
  onResetToToday,
}: CycleSummaryProps) => {
  return (
    <div role="region" aria-label="Navegación de ciclo">
      <DetailPeriodNav
        eyebrow={isCurrentCycle ? 'Ciclo actual' : 'Ciclo seleccionado'}
        label={formatCycleRange(
          statement.current_cycle_start,
          statement.current_cycle_end,
        )}
        previousLabel="Ciclo anterior"
        nextLabel="Ciclo siguiente"
        resetLabel="Volver al ciclo actual"
        canGoNext={canAdvanceToNextCreditCardCycle(statement.current_cycle_end)}
        showReset={!isCurrentCycle}
        onPrevious={onPreviousCycle}
        onNext={onNextCycle}
        onReset={onResetToToday}
      />
    </div>
  );
};

type StatementSummaryCardProps = {
  statement: CreditCardStatementResponse;
};

/** "Detalle del corte": folds under its header, one hairline row per figure. */
export const CreditCardStatementSummaryCard = ({ statement }: StatementSummaryCardProps) => {
  const [open, setOpen] = useState(false);
  const bodyId = useId();
  const isMissingCorte = statement.period_obligation?.confidence === 'missing';

  // Cuotas that are not among the charges. An imported total has them inside.
  const cuotas =
    statement.imported_statement_total != null
      ? 0
      : (statement.projected_installments_total ?? 0) + (statement.dated_installments_total ?? 0);

  const rows: { label: string; value: number | null; strong?: boolean }[] = [
    {
      label:
        statement.imported_statement_total != null ? 'Total importado' : 'Saldo del corte',
      value: statement.imported_statement_total ?? statement.last_statement_balance,
    },
    ...(cuotas > 0 ? [{ label: 'Cuotas de este corte', value: cuotas }] : []),
    { label: 'Pagos desde corte', value: statement.payments_since_last_cutoff },
    { label: 'Pagos aplicados', value: statement.payments_applied_to_statement },
    {
      label: 'Toca pagar este corte',
      value: isMissingCorte ? null : statement.next_due_payment,
      strong: true,
    },
  ];

  return (
    <GlassCard
      className="relative"
      icon={Receipt}
      title={
        // The pseudo-element makes the whole header the target.
        <button
          type="button"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={() => setOpen((value) => !value)}
          className="rounded-sm text-left outline-none before:absolute before:inset-x-0 before:top-0 before:h-16 before:rounded-2xl focus-visible:before:ring-2 focus-visible:before:ring-ring/50"
        >
          Detalle del corte
        </button>
      }
      subtitle={formatCycleRange(statement.statement_start, statement.statement_end)}
      actions={
        <ChevronDown
          className={cn(
            'mt-1.5 size-4 text-muted-foreground transition-transform duration-(--motion-base) motion-reduce:transition-none',
            open && 'rotate-180',
          )}
          aria-hidden
        />
      }
    >
      {open ? (
        <dl id={bodyId} className="divide-y divide-border/40">
          {rows.map(({ label, value, strong }) => (
            <div
              key={label}
              className="flex min-h-11 items-center justify-between gap-3 py-2 text-sm"
            >
              <dt className={strong ? 'font-semibold text-foreground' : 'text-muted-foreground'}>
                {label}
              </dt>
              <dd>
                {value == null ? '—' : <Money value={value} tone="neutral" />}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
    </GlassCard>
  );
};

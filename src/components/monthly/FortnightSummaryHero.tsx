'use client';

import {
  getFortnightRemainderCopy,
  type DueToPayCompositionRow,
} from '@/components/monthly/fortnight-summary-header';
import { KpiTile } from '@/components/glass/KpiTile';
import { CommitmentMeter } from '@/components/monthly/CommitmentMeter';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { cn, formatCurrency } from '@/lib/utils';
import { Banknote, Info, Wallet } from 'lucide-react';
import { useState } from 'react';
import { ResponsiveOverlay } from '@/components/overlay/responsive-overlay';
import { OVERLAY_GROUPED_CARD_CLASS } from '@/components/overlay/overlay-form';

type FortnightSummaryHeroProps = {
  periodIncome: number;
  /** Ingresos menos pagado, pendiente, nómina y resto de presupuesto. */
  incomeRemainder: number;
  /** Pagado + pendiente + nómina + presupuesto restante. */
  dueToPay: number;
  /**
   * Entra / toca pagar / te falta. En la quincena en curso se oculta:
   * Liquidez actual ya responde “¿alcanza el efectivo?”.
   */
  showIncomeRemainderBreakdown?: boolean;
  paidAmount: number;
  pendingAmount: number;
  /** Pagado + pendiente + nómina (segmento de efectivo del compromiso). */
  cashCommittedAmount: number;
  expenseCount?: number;
  paidExpenseCount?: number;
  unpaidExpenseCount?: number;
  compositionRows?: DueToPayCompositionRow[];
  /** Resto del presupuesto de la quincena (“Del presupuesto”). */
  leftoverAmount?: number;
  /** Deducciones de nómina incluidas en toca pagar / pendiente de la barra. */
  payrollDeductionAmount?: number;
  /** Cards with debt and a due date but no statement payment. Blocks green Alcanza. */
  obligationGapCount?: number;
};

const remainderToneClass: Record<
  ReturnType<typeof getFortnightRemainderCopy>['tone'],
  string
> = {
  surplus: 'text-status-income',
  shortfall: 'text-foreground',
  even: 'text-foreground',
  gap: 'text-status-pending',
};

type CompositionInfoProps = {
  compositionRows: DueToPayCompositionRow[];
};

/**
 * What the pending commitment includes. A real button (44px hit area) that
 * opens the list in a sheet on phones / dialog on desktop, since touch has no
 * hover; the hover tooltip stays for pointers. Rendered beside the legend
 * tile's own button, never inside it.
 */
const CompositionInfo = ({ compositionRows }: CompositionInfoProps) => {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Tooltip delayDuration={0}>
        <TooltipTrigger asChild>
          <button
            type="button"
            aria-label="Qué incluye pendiente"
            aria-haspopup="dialog"
            aria-expanded={open}
            onClick={() => setOpen(true)}
            className="group flex size-11 items-center justify-center rounded-full focus-visible:outline-none"
          >
            <span className="flex size-[22px] items-center justify-center rounded-full text-muted-foreground/70 transition-colors group-hover:text-muted-foreground group-focus-visible:ring-2 group-focus-visible:ring-ring/50">
              <Info className="size-3.5" aria-hidden data-icon="inline-start" />
            </span>
          </button>
        </TooltipTrigger>
        <TooltipContent
          side="top"
          className="hidden max-w-[16rem] space-y-1.5 px-3 py-2 text-left sm:block"
        >
          <p className="eyebrow text-muted-foreground">
            Qué incluye
          </p>
          <ul className="space-y-1">
            {compositionRows.map((row) => (
              <li key={row.key ?? row.label} className="text-xs">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="text-foreground">{row.label}</span>
                  <span className="font-sans tabular-nums">
                    {formatCurrency(row.amount)}
                  </span>
                </div>
                {row.note ? (
                  <p className="mt-0.5 text-caption leading-snug text-muted-foreground">
                    {row.note}
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
        </TooltipContent>
      </Tooltip>
      <ResponsiveOverlay
        open={open}
        onOpenChange={setOpen}
        title="Qué incluye pendiente"
        description="Lo que suma el pendiente de la quincena y de dónde sale."
        dismissLabel="Cerrar"
      >
        <ul className={OVERLAY_GROUPED_CARD_CLASS}>
          {compositionRows.map((row) => (
            <li key={row.key ?? row.label} className="px-3 py-2.5">
              <div className="flex items-baseline justify-between gap-3">
                <span className="min-w-0 text-sm text-foreground">
                  {row.label}
                </span>
                <span className="shrink-0 whitespace-nowrap font-sans text-sm font-semibold tabular-nums">
                  {formatCurrency(row.amount)}
                </span>
              </div>
              {row.note ? (
                <p className="mt-0.5 text-caption leading-snug text-muted-foreground">
                  {row.note}
                </p>
              ) : null}
            </li>
          ))}
        </ul>
      </ResponsiveOverlay>
    </>
  );
};

type FortnightAccountMetricsProps = {
  /** Saldos activos Efectivo + Débito (bruto, “en cuentas hoy”). */
  fundingInAccounts: number;
  /** Efectivo/débito menos pendiente, nómina y resto de presupuesto. */
  fundingLiquidity: number;
};

/** Balance actual + Liquidez actual tiles; only for the current or next calendar quincena. */
export const FortnightAccountMetrics = ({
  fundingInAccounts,
  fundingLiquidity,
}: FortnightAccountMetricsProps) => {
  const balanceNegative = fundingInAccounts < 0;
  const liquidityNegative = fundingLiquidity < 0;

  return (
    <div className="grid grid-cols-1 gap-3 min-[360px]:grid-cols-2 sm:gap-4">
      <KpiTile
        label="Balance actual"
        amount={fundingInAccounts}
        subtitle="Efectivo + débito hoy"
        icon={Banknote}
        tone={balanceNegative ? 'overdue' : 'success'}
        badge={balanceNegative ? 'Negativo' : 'Saludable'}
      />
      <KpiTile
        label="Liquidez actual"
        amount={fundingLiquidity}
        subtitle="Tras pendientes y presupuesto"
        icon={Wallet}
        tone={liquidityNegative ? 'overdue' : 'success'}
        badge={liquidityNegative ? 'Déficit' : 'Saludable'}
      />
    </div>
  );
};

export const FortnightSummaryHero = ({
  periodIncome,
  incomeRemainder,
  showIncomeRemainderBreakdown = true,
  paidAmount,
  pendingAmount,
  cashCommittedAmount,
  expenseCount = 0,
  paidExpenseCount = 0,
  unpaidExpenseCount = 0,
  compositionRows = [],
  leftoverAmount = 0,
  payrollDeductionAmount = 0,
  obligationGapCount = 0,
}: FortnightSummaryHeroProps) => {
  const copy = getFortnightRemainderCopy(incomeRemainder, { obligationGapCount });
  const remainderAbs = Math.abs(incomeRemainder);
  const remainderClass = remainderToneClass[copy.tone];
  const paidSubtitle =
    expenseCount > 0
      ? `${paidExpenseCount} de ${expenseCount} gastos`
      : '—';
  const pendingCountLabel =
    expenseCount > 0
      ? `${unpaidExpenseCount} gasto${unpaidExpenseCount !== 1 ? 's' : ''}`
      : null;
  const pendingSubtitle = [
    pendingCountLabel,
    payrollDeductionAmount > 0 ? 'incluye nómina' : null,
  ]
    .filter(Boolean)
    .join(' · ') || '—';

  return (
    <div className="@container min-w-0">
      <CommitmentMeter
        periodIncome={periodIncome}
        paidAmount={paidAmount}
        pendingAmount={pendingAmount}
        cashCommittedAmount={cashCommittedAmount}
        leftoverAmount={leftoverAmount}
        paidSubtitle={paidSubtitle}
        pendingSubtitle={pendingSubtitle}
        showFree={!showIncomeRemainderBreakdown}
        showHeader={false}
        remainderEntry={
          showIncomeRemainderBreakdown
            ? {
                label: copy.rowLabel,
                amount: remainderAbs,
                amountClassName: cn(
                  copy.tone === 'shortfall' && 'text-destructive',
                  copy.tone === 'surplus' && remainderClass,
                ),
                subtitle: copy.gapNote ?? 'Del ingreso',
              }
            : undefined
        }
        pendingAdornment={
          compositionRows.length > 0 ? (
            <CompositionInfo compositionRows={compositionRows} />
          ) : undefined
        }
      />
    </div>
  );
};

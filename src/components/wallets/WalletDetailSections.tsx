'use client';

import { useMemo } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Scale,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import { MetricCard } from '@/components/arc/metric-card/metric-card';
import { SegmentedControl, type SegmentedOption } from '@/components/segmented-control';
import { DETAIL_TAB_BAR_PROPS } from '@/components/credit-cards/credit-card-segmented-tabs';
import { GlassCard } from '@/components/glass/GlassCard';
import { PAYMENT_METHOD_LABELS } from '@/domain/payment-method';
import type { PaymentMethodType } from '@/domain/payment-method';
import { getProviderCardStyle } from '@/lib/provider-card-style';
import { STATUS_SOFT_CLASS, type StatusTone } from '@/lib/status-tone';
import { cn, formatCurrency } from '@/lib/utils';
import { DetailPeriodNav } from '@/components/wallets/DetailPeriodNav';
import { WalletFaceArt } from '@/components/wallets/WalletFaceArt';
import { WalletFaceIcon } from '@/components/wallets/WalletFaceIcon';
import type { WalletDetail } from '@/types/wallet-movements';

export const WalletDetailTabsList = ({
  options,
}: {
  options: readonly SegmentedOption[];
}) => (
  <SegmentedControl
    {...DETAIL_TAB_BAR_PROPS}
    ariaLabel="Secciones de la billetera"
    options={options}
  />
);

type VisualHeroProps = {
  wallet: WalletDetail;
};

export const WalletVisualHero = ({ wallet }: VisualHeroProps) => {
  const cardStyle = useMemo(
    () => getProviderCardStyle(wallet.provider_icon_key, wallet.type, 'wow'),
    [wallet.provider_icon_key, wallet.type],
  );

  const typeLabel =
    PAYMENT_METHOD_LABELS[wallet.type as PaymentMethodType] ?? wallet.type;
  const isNegative = wallet.amount < 0;

  // Match credit/store detail hero footprint. Content stays spread (header top,
  // saldo bottom); list→detail morph widens into this shell. The face is a flex
  // column because Safari ignores padding for h-full inside an aspect-ratio box.
  return (
    <div
      className="relative mx-auto w-full max-w-md lg:max-w-lg"
      role="region"
      aria-label={`Billetera ${wallet.name}`}
    >
      <div
        className={cn(
          'relative flex w-full flex-col overflow-hidden rounded-face border aspect-[1.586] [container-type:inline-size] p-4 text-white shadow-face ring-1 ring-inset ring-white/10 sm:p-5',
          !cardStyle && 'border-white/15 bg-chrome-ink',
          isNegative && 'ring-status-expense/55',
        )}
        style={cardStyle}
      >
        <WalletFaceArt />
        {isNegative ? (
          <span className="pointer-events-none absolute inset-x-0 top-0 h-1 bg-linear-to-r from-transparent via-status-expense/80 to-transparent" />
        ) : null}

        <div className="relative flex min-h-0 flex-1 flex-col justify-between gap-2">
          <div className="flex items-start justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <WalletFaceIcon providerIconKey={wallet.provider_icon_key} type={wallet.type} />
              <div className="min-w-0">
                <p
                  className="truncate text-sm font-semibold leading-tight opacity-95"
                  title={wallet.name}
                >
                  {wallet.name}
                </p>
                <p className="eyebrow opacity-60">
                  {typeLabel}
                </p>
              </div>
            </div>
            {!wallet.active ? (
              <span className="rounded-full border border-white/20 bg-white/10 px-2 py-0.5 eyebrow opacity-80">
                Inactiva
              </span>
            ) : null}
          </div>

          <div className="min-w-0 space-y-1">
            <p className="eyebrow opacity-70">
              Saldo disponible
            </p>
            <p className="break-words text-[clamp(1.5rem,9cqw,2.25rem)] font-bold font-sans tabular-nums leading-snug tracking-tight">
              {formatCurrency(wallet.amount)}
            </p>
            {isNegative ? (
              <p className="text-xs font-medium text-white/85">
                Saldo en rojo: revisa los movimientos del periodo
              </p>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
};

/** Below this, the balance icon warns. */
const LOW_RUNWAY_DAYS = 7;

type PeriodMetric = {
  key: string;
  label: string;
  amount: number;
  context: string;
  icon: LucideIcon;
  tone: StatusTone;
  /** The figure still belongs to the previous period. */
  stale?: boolean;
};

const WalletPeriodMetrics = ({ metrics }: { metrics: PeriodMetric[] }) => (
  // The tokens turn MetricCard's own surface into the faint inset of a glass card.
  <div
    className="grid grid-cols-1 gap-2 [--border:rgb(15_23_42_/_0.08)] [--card:rgb(255_255_255_/_0.04)] [--shadow-card:none] min-[360px]:grid-cols-2 lg:grid-cols-4 dark:[--border:rgb(255_255_255_/_0.08)] dark:[--card:rgb(255_255_255_/_0.05)]"
    role="group"
    aria-label="Totales del periodo"
  >
    {metrics.map(({ key, label, amount, context, icon: Icon, tone, stale }) => (
      <div
        key={key}
        className={cn('min-w-0 transition-opacity only:col-span-full', stale && 'opacity-40')}
        aria-busy={stale || undefined}
      >
        <MetricCard
          label={label}
          value={Math.abs(amount)}
          prefix={amount < 0 ? '-$' : '$'}
          decimals={2}
          context={context}
          icon={
            <div
              className={cn(
                'flex size-7 items-center justify-center rounded-lg',
                STATUS_SOFT_CLASS[tone],
              )}
            >
              <Icon className="size-4" />
            </div>
          }
        />
      </div>
    ))}
  </div>
);

type PeriodSummaryProps = {
  rangeLabel: string;
  isCurrentMonth: boolean;
  currentBalance: number;
  /** Null when the period could not be loaded: only the balance shows. */
  totals: { inflow: number; outflow: number; net: number } | null;
  /** The totals on hand belong to the period shown before. */
  pending: boolean;
  movementCount: number;
  averageDailyOutflow: number;
  runwayDays: number | null;
  onPrevious: () => void;
  onNext: () => void;
  onResetToToday: () => void;
};

export const WalletPeriodSummary = ({
  rangeLabel,
  isCurrentMonth,
  currentBalance,
  totals,
  pending,
  movementCount,
  averageDailyOutflow,
  runwayDays,
  onPrevious,
  onNext,
  onResetToToday,
}: PeriodSummaryProps) => {
  const runwayLabel =
    runwayDays == null
      ? null
      : runwayDays === 1
        ? 'Cubre 1 día'
        : `Cubre ${runwayDays} días`;

  const metrics: PeriodMetric[] = [
    {
      key: 'balance',
      label: 'Saldo actual',
      amount: currentBalance,
      context: runwayLabel ?? 'Al día de hoy',
      icon: Wallet,
      tone:
        currentBalance < 0
          ? 'expense'
          : runwayDays != null && runwayDays < LOW_RUNWAY_DAYS
            ? 'pending'
            : 'info',
    },
  ];
  if (totals) {
    const { inflow, outflow, net } = totals;
    metrics.push(
      {
        key: 'inflow',
        label: 'Ingresos',
        stale: pending,
        amount: inflow,
        context: rangeLabel,
        icon: ArrowDownLeft,
        tone: 'income',
      },
      {
        key: 'outflow',
        label: 'Egresos',
        stale: pending,
        amount: outflow,
        context:
        averageDailyOutflow > 0
          ? `${formatCurrency(averageDailyOutflow)} al día`
          : rangeLabel,
        icon: ArrowUpRight,
        tone: 'expense',
      },
      {
        key: 'net',
        label: 'Neto',
        stale: pending,
        amount: net,
        context:
        movementCount === 0
          ? 'Sin movimientos'
          : movementCount === 1
            ? '1 movimiento'
            : `${movementCount} movimientos`,
        icon: Scale,
        tone: net < 0 ? 'expense' : 'info',
      },
    );
  }

  return (
    <GlassCard className="space-y-3 sm:space-y-4" aria-label="Periodo y totales">
      <DetailPeriodNav
        eyebrow={isCurrentMonth ? 'Mes actual' : 'Periodo'}
        label={rangeLabel}
        previousLabel="Mes anterior"
        nextLabel="Mes siguiente"
        resetLabel="Volver al mes actual"
        canGoNext={!isCurrentMonth}
        showReset={!isCurrentMonth}
        onPrevious={onPrevious}
        onNext={onNext}
        onReset={onResetToToday}
      />
      <WalletPeriodMetrics metrics={metrics} />
    </GlassCard>
  );
};

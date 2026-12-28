'use client';

import { useState } from 'react';
import { ChevronRight } from 'lucide-react';
import EmptyState from '@/components/EmptyState';
import { GlassInset } from '@/components/glass/GlassInset';
import { StatusChip } from '@/components/glass/StatusChip';
import { LenderIcon } from '@/components/loans/LenderIdentity';
import { WalletProviderIcon } from '@/components/wallets/WalletProviderIcon';
import { LiquidityLoanContractsOverlay } from '@/components/wallets/liquidity/LiquidityLoanContractsOverlay';
import { cn, formatCurrency } from '@/lib/utils';
import type { MonthDebtItem } from '@/lib/finance/liquidity-month-debt-items';

const KIND_LABEL: Record<MonthDebtItem['kind'], string> = {
  card: 'Tarjeta',
  msi: 'Compra a meses',
  loan: 'Préstamo',
};

const ROW_CLASS = 'flex min-h-14 w-full min-w-0 items-center gap-2.5 px-3 py-2.5 text-left';
const ROW_ICON_CLASS = 'h-9 w-9 rounded-lg text-caption';
const ROW_ICON_INNER_CLASS = 'h-4 w-4';

export type MonthDebtListMode = 'remaining' | 'payment';

type LiquidityMonthDebtItemsListProps = {
  items: MonthDebtItem[];
  emptyMessage: string;
  mode: MonthDebtListMode;
  /** The month's own total (chart `outstanding_debt_total`), so both figures agree. */
  totalOverride: number;
  /** Month the items belong to (YYYY-MM); labels the contracts overlay. */
  monthKey: string;
};

export const LiquidityMonthDebtItemsList = ({
  items,
  emptyMessage,
  mode,
  totalOverride,
  monthKey,
}: LiquidityMonthDebtItemsListProps) => {
  const [contractsItem, setContractsItem] = useState<MonthDebtItem | null>(null);
  const rows = items
    .map((item) => ({
      item,
      amount: mode === 'payment' ? (item.payment_amount ?? 0) : item.amount,
    }))
    .filter((row) => row.amount > 0);

  if (rows.length === 0) return <EmptyState message={emptyMessage} className="py-8" />;

  return (
    <>
      <GlassInset className="divide-y divide-border/40 overflow-hidden p-0">
        <ul className="divide-y divide-border/40" role="list">
          {rows.map(({ item, amount }) => {
            const hasContracts = (item.contracts?.length ?? 0) > 0;
            const body = (
              <>
                {item.kind === 'loan' ? (
                  <LenderIcon
                    name={item.lender_name ?? item.title}
                    providerIconKey={item.lender_icon_key}
                    className={ROW_ICON_CLASS}
                    iconClassName={ROW_ICON_INNER_CLASS}
                  />
                ) : (
                  <WalletProviderIcon
                    providerIconKey={item.wallet_icon_key}
                    className={ROW_ICON_CLASS}
                    iconClassName={ROW_ICON_INNER_CLASS}
                  />
                )}
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold leading-tight text-foreground" title={item.title}>
                    {item.title}
                  </p>
                  <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 text-caption text-muted-foreground">
                    <StatusChip tone="neutral">{KIND_LABEL[item.kind]}</StatusChip>
                    {item.subtitle ? <span className="min-w-0 truncate">{item.subtitle}</span> : null}
                  </div>
                </div>
                <p className="shrink-0 text-sm font-semibold tabular-nums text-foreground">
                  {formatCurrency(amount)}
                </p>
                {hasContracts ? (
                  <ChevronRight className="-mr-1 size-4 shrink-0 text-muted-foreground" aria-hidden />
                ) : null}
              </>
            );
            return (
              <li key={item.id}>
                {hasContracts ? (
                  <button
                    type="button"
                    onClick={() => setContractsItem(item)}
                    className={cn(
                      ROW_CLASS,
                      'transition-colors hover:bg-foreground/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/50',
                    )}
                    aria-label={`Ver contratos de ${item.title}, ${formatCurrency(amount)}`}
                  >
                    {body}
                  </button>
                ) : (
                  <div className={ROW_CLASS}>{body}</div>
                )}
              </li>
            );
          })}
        </ul>
        <p className="flex items-center justify-between gap-2 px-3 py-3">
          <span className="text-sm font-medium text-muted-foreground">
            {mode === 'payment' ? 'Total del mes' : 'Total adeudo'}
          </span>
          <span className="text-base font-bold tabular-nums text-foreground">{formatCurrency(totalOverride)}</span>
        </p>
      </GlassInset>
      <LiquidityLoanContractsOverlay
        item={contractsItem}
        monthKey={monthKey}
        onOpenChange={(open) => {
          if (!open) setContractsItem(null);
        }}
      />
    </>
  );
};

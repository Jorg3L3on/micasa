'use client';

import { useState } from 'react';
import { ReceiptText } from 'lucide-react';
import { GlassCard } from '@/components/glass/GlassCard';
import { InCardTabs } from '@/components/glass/InCardTabs';
import {
  LiquidityMonthDebtItemsList,
  type MonthDebtListMode,
} from '@/components/wallets/liquidity/LiquidityMonthDebtItemsList';
import { formatMonthYearLabel } from '@/components/wallets/liquidity/liquidity-personalization';
import {
  monthDebtItemsTotal,
  monthDebtPaymentsTotal,
  type MonthDebtItem,
} from '@/lib/finance/liquidity-month-debt-items';

type LiquidityMonthDebtTabsProps = {
  items: MonthDebtItem[];
  outstandingTotal?: number;
  /** Month the items belong to (YYYY-MM). */
  monthKey: string;
};

const MODES = [
  { value: 'payment', label: 'Pagos del mes' },
  { value: 'remaining', label: 'Adeudo al cierre' },
] as const;

export const LiquidityMonthDebtTabs = ({
  items,
  outstandingTotal,
  monthKey,
}: LiquidityMonthDebtTabsProps) => {
  const [mode, setMode] = useState<MonthDebtListMode>('payment');
  const isPayment = mode === 'payment';
  const count = items.filter((item) =>
    isPayment ? (item.payment_amount ?? 0) > 0 : item.amount > 0,
  ).length;
  const noun = isPayment
    ? count === 1 ? 'pago' : 'pagos'
    : count === 1 ? 'cuenta con saldo' : 'cuentas con saldo';

  return (
    <GlassCard
      icon={ReceiptText}
      title="Qué pagas"
      subtitle={`${formatMonthYearLabel(monthKey)} · ${count} ${noun}`}
    >
      <div className="space-y-3">
        <InCardTabs label="Deudas del mes" showLabel={false} value={mode} options={MODES} onChange={setMode} />
        <LiquidityMonthDebtItemsList
          items={items}
          mode={mode}
          monthKey={monthKey}
          totalOverride={
            isPayment ? monthDebtPaymentsTotal(items) : (outstandingTotal ?? monthDebtItemsTotal(items))
          }
          emptyMessage={
            isPayment
              ? 'Ese mes no tienes pagos programados de deudas.'
              : 'Ese mes no hay adeudo de tarjetas, tiendas ni préstamos.'
          }
        />
      </div>
    </GlassCard>
  );
};

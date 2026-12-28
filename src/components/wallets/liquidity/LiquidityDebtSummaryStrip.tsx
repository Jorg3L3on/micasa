'use client';

import { GlassInset } from '@/components/glass/GlassInset';
import { Button } from '@/components/ui/button';
import { debtCompositionParts } from '@/lib/finance/liquidity-debt-breakdown';
import { formatCurrency } from '@/lib/utils';
import type { LiquidityDebtBreakdown } from '@/types/catalog';

type LiquidityDebtSummaryStripProps = {
  breakdown: LiquidityDebtBreakdown;
  error?: boolean;
  onRetry?: () => void;
};

export const LiquidityDebtSummaryStrip = ({
  breakdown,
  error = false,
  onRetry,
}: LiquidityDebtSummaryStripProps) => {
  if (error) {
    return (
      <GlassInset role="alert" className="flex flex-wrap items-center justify-between gap-2">
        <p className="min-w-0 flex-1 basis-48 text-sm text-foreground">
          No pudimos cargar de qué están hechas tus deudas.
        </p>
        {onRetry ? (
          <Button type="button" variant="outline" className="h-11 rounded-xl" onClick={onRetry}>
            Reintentar
          </Button>
        ) : null}
      </GlassInset>
    );
  }

  if (breakdown.debtTotal <= 0) return null;

  return (
    <GlassInset role="region" aria-label="Resumen de deudas">
      <p className="text-caption text-muted-foreground">Debes</p>
      <p className="text-2xl font-bold tabular-nums text-foreground">
        {formatCurrency(breakdown.debtTotal)}
      </p>
      <dl className="mt-2 space-y-1.5">
        {debtCompositionParts(breakdown).map((part) => (
          <div key={part.key} className="flex items-baseline justify-between gap-3 text-sm">
            <dt className="text-muted-foreground">{part.label}</dt>
            <dd className="font-medium tabular-nums text-foreground">{formatCurrency(part.amount)}</dd>
          </div>
        ))}
      </dl>
    </GlassInset>
  );
};

'use client';

import { useEffect, useRef, useState } from 'react';
import { ShoppingBag, Wallet } from 'lucide-react';
import { GlassCard } from '@/components/glass/GlassCard';
import { GlassInset } from '@/components/glass/GlassInset';
import { PageState } from '@/components/glass/PageState';
import { StatusChip } from '@/components/glass/StatusChip';
import {
  MONTHLY_PANEL_CONTENT_GRID_CLASS,
  MONTHLY_PANEL_MAIN_COLUMN_CLASS,
  MONTHLY_PANEL_SIDEBAR_COLUMN_CLASS,
} from '@/components/monthly/MonthlyPanelLayout';
import { MONTHLY_LIQUID_PANEL_CLASS } from '@/components/monthly/monthly-panel-shell';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useIsMobile } from '@/hooks/use-mobile';
import { formatMoney } from '@/lib/money';
import { cn } from '@/lib/utils';
import { PURCHASE_COPY as C } from '@/components/wallets/liquidity/purchase/copy';
import { PurchaseForm } from '@/components/wallets/liquidity/purchase/PurchaseForm';
import { KpiTiles, VerdictPanel } from '@/components/wallets/liquidity/purchase/VerdictPanel';
import { QuincenaPanel, QuincenaTable } from '@/components/wallets/liquidity/purchase/QuincenaPanel';
import { AssumptionsPanel, PaymentCalendar } from '@/components/wallets/liquidity/purchase/PlanPanels';
import {
  usePurchaseSimulation,
  type PurchaseSimulationController,
} from '@/components/wallets/liquidity/purchase/use-purchase-simulation';

const ResultSkeleton = () => (
  <div className="flex flex-col gap-5" aria-busy="true" aria-label={C.calculating}>
    <div className={cn(MONTHLY_LIQUID_PANEL_CLASS, 'space-y-3 p-4')}>
      <Skeleton className="h-4 w-32" />
      <Skeleton className="h-8 w-2/3" />
      <Skeleton className="h-4 w-full" />
    </div>
    <div className="grid grid-cols-1 gap-3 min-[360px]:grid-cols-2 sm:gap-4">
      {Array.from({ length: 4 }, (_, i) => (
        <div key={i} className={cn(MONTHLY_LIQUID_PANEL_CLASS, 'space-y-2 p-3 sm:p-4')}>
          <Skeleton className="h-3 w-20 rounded-full" />
          <Skeleton className="h-6 w-24" />
        </div>
      ))}
    </div>
    <div className={cn(MONTHLY_LIQUID_PANEL_CLASS, 'flex h-60 items-end gap-1 p-4')}>
      {[40, 62, 30, 55, 20, 70, 48, 60, 35, 66, 44, 58].map((h, i) => <Skeleton key={i} className="flex-1 rounded-sm" style={{ height: `${h}%` }} />)}
    </div>
  </div>
);

export const PurchaseResults = ({ sim }: { sim: PurchaseSimulationController }) => {
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const { result, loading, error } = sim;

  if (!sim.hasBody && !result) {
    return (
      <PageState kind="empty" icon={ShoppingBag} title={C.emptyTitle} description={C.emptyBody} className="max-w-none" />
    );
  }
  if (!result) {
    return (
      error ? (
        <PageState kind="error" title={C.errorTitle} description={error} onRetry={sim.retry} className="max-w-none" />
      ) : sim.fieldError ? (
        <PageState kind="empty" icon={ShoppingBag} title={C.emptyTitle} description={C.fixField} className="max-w-none" />
      ) : (
        <ResultSkeleton />
      )
    );
  }

  const wrongField = sim.fieldError != null;
  const dimmed = loading || error != null || wrongField;
  return (
    <div className="flex flex-col gap-5">
      {loading ? (
        <p role="status" className="flex justify-end"><StatusChip tone="neutral">{C.calculating}</StatusChip></p>
      ) : null}
      {error ? (
        <GlassCard as="div" role="alert" className="space-y-3">
          <div>
            <p className="text-sm font-semibold">{C.errorTitle}</p>
            <p className="mt-0.5 text-sm text-muted-foreground">{error} {C.previousResult} abajo.</p>
          </div>
          <Button type="button" variant="outline" className="h-11 rounded-xl" onClick={sim.retry}>{C.retry}</Button>
        </GlassCard>
      ) : wrongField ? (
        <GlassCard as="div" role="status">
          <p className="text-sm font-semibold">{C.previousResult}</p>
          <p className="mt-0.5 text-sm text-muted-foreground">{C.fixField}</p>
        </GlassCard>
      ) : null}
      <VerdictPanel result={result} dimmed={dimmed} />
      <KpiTiles result={result} dimmed={dimmed} />
      <QuincenaPanel
        result={result}
        selectedKey={selectedKey}
        onSelect={setSelectedKey}
        dimmed={dimmed}
      />
      <QuincenaTable result={result} selectedKey={selectedKey} onSelect={setSelectedKey} dimmed={dimmed} />
      <PaymentCalendar result={result} dimmed={dimmed} />
      <AssumptionsPanel result={result} />
    </div>
  );
};

/** Análisis › Simular compra (MIC-I17). Replaces the Plan tab. */
export const PurchaseSimulatorTab = ({ refreshToken = 0 }: { refreshToken?: number }) => {
  const sim = usePurchaseSimulation();
  const { retry } = sim;
  const refreshedRef = useRef(refreshToken);
  // Read balances again in place, keeping the form and the last result.
  useEffect(() => {
    if (refreshedRef.current === refreshToken) return;
    refreshedRef.current = refreshToken;
    retry();
  }, [refreshToken, retry]);
  const isMobile = useIsMobile();
  const [formOpen, setFormOpen] = useState(true);
  const resultsRef = useRef<HTMLDivElement>(null);
  // "Ver el impacto" folds the form: bring the verdict right below the header.
  useEffect(() => {
    if (formOpen) return;
    const results = resultsRef.current;
    if (!results) return;
    const smooth = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    results.focus({ preventScroll: true });
    results.scrollIntoView?.({ block: 'start', behavior: smooth ? 'smooth' : 'auto' });
  }, [formOpen]);

  if (sim.walletsError && !sim.wallets) {
    return (
      <PageState kind="error" title={C.errorTitle} description={sim.walletsError} onRetry={sim.retry} />
    );
  }
  if (!sim.wallets) return <ResultSkeleton />;
  if (sim.wallets.length === 0) {
    return (
      <PageState kind="empty" icon={Wallet} title={C.noWalletsTitle} description={C.noWalletsBody} action={{ label: C.addWallet, href: '/wallets' }} />
    );
  }

  const folded = isMobile && !formOpen && sim.draft.total > 0 && !sim.fieldError;
  const wallet = sim.wallets.find((w) => w.id === sim.draft.walletId);
  const how =
    sim.draft.mode === 'contado'
      ? `De contado${wallet ? ` con ${wallet.name}` : ''}`
      : sim.draft.mode === 'msi'
        ? `${sim.draft.months} meses sin intereses${wallet ? ` con ${wallet.name}` : ''}`
        : `${typeof sim.draft.lender === 'number' ? 'Con intereses en tu tarjeta' : 'Crédito nuevo'} a ${sim.draft.creditMonths} meses`;

  return (
    <div className="flex flex-col gap-5">
      {sim.notice ? (
        <GlassCard as="div" role="status" className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <span>{sim.notice}</span>
          <button type="button" onClick={sim.dismissNotice} className="min-h-11 text-xs font-semibold text-primary-text underline underline-offset-4">{C.understood}</button>
        </GlassCard>
      ) : null}
      <div className={MONTHLY_PANEL_CONTENT_GRID_CLASS}>
        <aside aria-label={C.formTitle} className={cn(MONTHLY_PANEL_SIDEBAR_COLUMN_CLASS, 'xl:order-2 xl:sticky xl:top-24')}>
          {folded ? (
            <GlassCard
              icon={ShoppingBag}
              title={C.formTitle}
              subtitle={C.formSubtitle}
              actions={<Button type="button" variant="outline" className="h-11 rounded-xl" onClick={() => setFormOpen(true)}>{C.edit}</Button>}
            >
              <GlassInset>
                <p className="flex justify-between gap-3 text-sm font-semibold">
                  <span className="truncate" title={sim.draft.name || 'Tu compra'}>{sim.draft.name || 'Tu compra'}</span>
                  <span className="tabular-nums">{formatMoney(sim.draft.total)}</span>
                </p>
                <p className="text-caption text-muted-foreground">{how}</p>
              </GlassInset>
            </GlassCard>
          ) : (
            <PurchaseForm
              wallets={sim.wallets}
              draft={sim.draft}
              onChange={sim.update}
              result={sim.result}
              fieldError={sim.fieldError}
              onSeeImpact={isMobile ? () => setFormOpen(false) : undefined}
            />
          )}
        </aside>
        <div ref={resultsRef} tabIndex={-1} className={cn(MONTHLY_PANEL_MAIN_COLUMN_CLASS, 'scroll-mt-24 outline-none xl:order-1')}>
          <PurchaseResults sim={sim} />
        </div>
      </div>
    </div>
  );
};

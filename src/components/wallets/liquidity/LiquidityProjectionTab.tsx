'use client';

import { useEffect, useMemo, useState } from 'react';
import { CalendarDays, LineChart } from 'lucide-react';
import {
  liquidityPanelDebtItems,
  type LiquidityPanelResponse,
} from '@/lib/finance/liquidity-panel-view';
import {
  JumpToCurrentMonth,
  LiquidityChromeHeader,
} from '@/components/wallets/liquidity/LiquidityChromeHeader';
import { LiquidityFutureTimeline } from '@/components/wallets/liquidity/LiquidityFutureTimeline';
import {
  LiquidityMonthEvents,
  LiquidityMonthMetrics,
} from '@/components/wallets/liquidity/LiquidityMonthFocus';
import { LiquidityMonthDebtTabs } from '@/components/wallets/liquidity/LiquidityMonthDebtTabs';
import {
  resolveInitialMonthKey,
  type LiquidityChartRangeId,
  type LiquidityCustomChartRange,
} from '@/components/wallets/liquidity/liquidity-personalization';
import { MONTHLY_PANEL_MAIN_COLUMN_CLASS } from '@/components/monthly/MonthlyPanelLayout';
import { GlassCard } from '@/components/glass/GlassCard';
import { PageState } from '@/components/glass/PageState';
import { LiquidityProjectionSkeleton } from '@/components/wallets/liquidity/liquidity-skeletons';
import {
  clampCustomChartRangeToAvailable,
  DEFAULT_LIQUIDITY_CHART_RANGE,
  defaultCustomChartRange,
  resolveDebtPayoffMonthKey,
  resolveLiquidityChartRange,
  type LiquidityChartPresetId,
} from '@/lib/finance/liquidity-chart-range';
import { cn } from '@/lib/utils';

export type LiquidityProjectionTabProps = {
  data: LiquidityPanelResponse | null;
  loading: boolean;
  error: string | null;
  onReload: () => void;
  selectedMonthKey: string;
  onSelectedMonthKeyChange: (monthKey: string) => void;
};

export function LiquidityProjectionTab({
  data,
  loading,
  error,
  onReload,
  selectedMonthKey,
  onSelectedMonthKeyChange,
}: LiquidityProjectionTabProps) {
  const [chartRange, setChartRange] = useState<LiquidityChartRangeId>(
    DEFAULT_LIQUIDITY_CHART_RANGE,
  );
  const [customRange, setCustomRange] = useState<LiquidityCustomChartRange | null>(null);
  const [lastPreset, setLastPreset] = useState<LiquidityChartPresetId>(
    DEFAULT_LIQUIDITY_CHART_RANGE,
  );

  const handleChartRangeChange = (next: LiquidityChartRangeId) => {
    if (next !== 'custom') setLastPreset(next);
    setChartRange(next);
  };

  const handleCustomRangeChange = (range: LiquidityCustomChartRange) => {
    const available = data?.monthly_series.map((month) => month.month_key) ?? [];
    setCustomRange(clampCustomChartRangeToAvailable(range, available));
    setChartRange('custom');
  };

  const availableMonthKeys = useMemo(
    () => data?.monthly_series.map((month) => month.month_key) ?? [],
    [data],
  );

  const payoffMonthKey = useMemo(
    () =>
      resolveDebtPayoffMonthKey(
        (data?.monthly_series ?? []).map((month) => ({
          monthKey: month.month_key,
          paymentsDue: month.payments_total,
        })),
      ),
    [data?.monthly_series],
  );

  const visibleRange = useMemo<LiquidityCustomChartRange | null>(() => {
    if (!data || availableMonthKeys.length === 0) return null;
    const custom =
      chartRange === 'custom'
        ? (customRange ?? defaultCustomChartRange(data.as_of, availableMonthKeys))
        : null;
    const bounds = resolveLiquidityChartRange(chartRange, data.as_of, custom, payoffMonthKey);
    return clampCustomChartRangeToAvailable(bounds, availableMonthKeys);
  }, [availableMonthKeys, chartRange, customRange, data, payoffMonthKey]);

  useEffect(() => {
    if (!data || availableMonthKeys.length === 0) return;
    if (selectedMonthKey && availableMonthKeys.includes(selectedMonthKey)) return;
    onSelectedMonthKeyChange(resolveInitialMonthKey(availableMonthKeys, data.as_of));
  }, [availableMonthKeys, data, onSelectedMonthKeyChange, selectedMonthKey]);

  const resolvedMonthKey =
    selectedMonthKey && availableMonthKeys.includes(selectedMonthKey)
      ? selectedMonthKey
      : resolveInitialMonthKey(availableMonthKeys, data?.as_of ?? '');
  const selectedMonth =
    data?.monthly_series.find((month) => month.month_key === resolvedMonthKey) ?? null;
  const selectedDebtItems = useMemo(
    () => (data ? liquidityPanelDebtItems(data, resolvedMonthKey) : []),
    [data, resolvedMonthKey],
  );

  /**
   * The month stepper walks every projected month. When the pick lands outside
   * the chart window, the window grows to include it (as a custom range) so the
   * user never has to change the range first.
   */
  const handleSelectMonth = (monthKey: string) => {
    onSelectedMonthKeyChange(monthKey);
    if (!visibleRange) return;
    if (monthKey >= visibleRange.fromMonthKey && monthKey <= visibleRange.toMonthKey) return;
    setCustomRange(
      clampCustomChartRangeToAvailable(
        {
          fromMonthKey:
            monthKey < visibleRange.fromMonthKey ? monthKey : visibleRange.fromMonthKey,
          toMonthKey: monthKey > visibleRange.toMonthKey ? monthKey : visibleRange.toMonthKey,
        },
        availableMonthKeys,
      ),
    );
    setChartRange('custom');
  };
  const selectedEvents = (data?.projection_events ?? []).filter(
    (event) => event.month_key === resolvedMonthKey,
  );
  const currentMonthKey = data?.as_of.slice(0, 7) ?? '';
  const isRefreshing = loading && data !== null;

  if (error) {
    return (
      <PageState
        kind="error"
        title="No pudimos cargar tu proyección"
        description="Revisa tu conexión e inténtalo de nuevo. Tus datos siguen igual."
        onRetry={onReload}
      />
    );
  }
  if (!data) return loading ? <LiquidityProjectionSkeleton /> : null;

  const hasDebts = data.monthly_series.some(
    (month) => month.payments_total > 0 || (month.outstanding_debt_total ?? 0) > 0,
  );
  if (!hasDebts) {
    return (
      <PageState
        kind="empty"
        icon={LineChart}
        title="No tienes deudas por proyectar"
        description="Cuando debas algo en una tarjeta o un préstamo, aquí verás mes a mes cuánto pagas y cuándo terminas."
      />
    );
  }

  const selectedIndex = data.monthly_series.findIndex((month) => month.month_key === resolvedMonthKey);
  const canJumpToCurrent =
    resolvedMonthKey !== currentMonthKey && availableMonthKeys.includes(currentMonthKey);

  return (
    <div
      className={cn(
        MONTHLY_PANEL_MAIN_COLUMN_CLASS,
        'space-y-5 transition-opacity',
        isRefreshing && 'opacity-60',
      )}
      aria-busy={isRefreshing}
    >
      <GlassCard
        icon={CalendarDays}
        title="Mes en detalle"
        subtitle="Lo que pagas de deudas y lo que queda a deber."
        actions={
          canJumpToCurrent ? (
            <JumpToCurrentMonth onClick={() => handleSelectMonth(currentMonthKey)} />
          ) : undefined
        }
      >
        <div className="space-y-3">
          <LiquidityChromeHeader
            monthKeys={availableMonthKeys}
            selectedMonthKey={resolvedMonthKey}
            currentMonthKey={currentMonthKey}
            onSelectMonth={handleSelectMonth}
          />
          {selectedMonth ? (
            <LiquidityMonthMetrics
              month={selectedMonth}
              debtItems={selectedDebtItems}
              previousMonth={data.monthly_series[selectedIndex - 1] ?? null}
            />
          ) : null}
          <LiquidityMonthEvents events={selectedEvents} />
        </div>
      </GlassCard>

      <LiquidityFutureTimeline
        months={data.monthly_series}
        events={data.projection_events ?? []}
        visibleRange={visibleRange}
        onVisibleRangeChange={handleCustomRangeChange}
        chartRange={chartRange}
        customRange={chartRange === 'custom' ? visibleRange : null}
        lastPreset={lastPreset}
        onChartRangeChange={handleChartRangeChange}
        selectedMonthKey={resolvedMonthKey}
        onSelectMonth={onSelectedMonthKeyChange}
      />

      {selectedMonth ? (
        <LiquidityMonthDebtTabs
          monthKey={selectedMonth.month_key}
          items={selectedDebtItems}
          outstandingTotal={selectedMonth.outstanding_debt_total ?? 0}
        />
      ) : null}
    </div>
  );
}

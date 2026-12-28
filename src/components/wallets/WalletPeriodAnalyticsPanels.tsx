'use client';

import { motion, useReducedMotion } from 'framer-motion';
import {
  Activity,
  ArrowDownLeft,
  ArrowUpRight,
  BarChart3,
  PieChart as PieChartIcon,
  Star,
  TrendingUp,
} from 'lucide-react';
import {
  Area,
  Bar,
  CartesianGrid,
  Cell,
  ComposedChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { GlassCard } from '@/components/glass/GlassCard';
import { GlassInset } from '@/components/glass/GlassInset';
import { CategoryLabel } from '@/components/categories/CategoryLabel';
import { ChartTooltip } from '@/components/charts/chart-tooltip';
import { CHART_AXIS_TICK, CHART_COLOR, chartSliceColor } from '@/components/charts/chart-theme';
import { EASE_OUT } from '@/components/motion/ease';
import { RevealGroup, RevealItem } from '@/components/motion/reveal';
import { Money } from '@/components/money';
import type { WalletPeriodAnalytics } from '@/lib/finance/wallet-period-analytics';
import { formatAxisMoney } from '@/lib/money';
import { cn, formatDate } from '@/lib/utils';

type WalletPeriodAnalyticsPanelsProps = {
  analytics: WalletPeriodAnalytics;
  /** Month inside a sentence: "diciembre". */
  rangePhrase: string;
  /** The panels stay mounted; turning active replays the reveal and the charts. */
  active?: boolean;
};

/** Operate motion limit, in ms. */
const CHART_ANIMATION_MS = 320;

const FLOW_FILL = {
  inflow: CHART_COLOR.income,
  outflow: CHART_COLOR.expense,
  cumulative: CHART_COLOR.info,
} as const;

/** One label every five days: 1, 6, 11… */
const DAY_TICK_INTERVAL = 4;

const FLOW_LEGEND = [
  { label: 'Ingresos', color: FLOW_FILL.inflow, markerClass: 'size-2 rounded-full' },
  { label: 'Egresos', color: FLOW_FILL.outflow, markerClass: 'size-2 rounded-full' },
  // A line, like the series: in dark it is close to Ingresos in hue.
  { label: 'Neto acumulado', color: FLOW_FILL.cumulative, markerClass: 'h-0.5 w-3 rounded-full' },
] as const;

const EmptyChartState = ({ message }: { message: string }) => (
  <p className="flex min-h-40 items-center justify-center px-4 text-center text-body text-muted-foreground">
    {message}
  </p>
);

const InsightStat = ({
  icon: Icon,
  label,
  value,
}: {
  icon: typeof Activity;
  label: string;
  value: string;
}) => (
  <GlassInset className="px-3 py-2">
    <div className="mb-1 flex items-center gap-1.5 eyebrow text-muted-foreground">
      <Icon className="h-3.5 w-3.5" aria-hidden data-icon="inline-start" />
      {label}
    </div>
    <p className="font-sans text-sm font-bold tabular-nums text-foreground">
      {value}
    </p>
  </GlassInset>
);

export const WalletPeriodAnalyticsPanels = ({
  analytics,
  rangePhrase,
  active = true,
}: WalletPeriodAnalyticsPanelsProps) => {
  const reduceMotion = useReducedMotion();
  const chartMotion = {
    isAnimationActive: !reduceMotion,
    animationDuration: CHART_ANIMATION_MS,
  };
  // A new key remounts the chart, which is what replays its entrance.
  const chartKey = active ? 'active' : 'idle';
  const topCategories = analytics.categoryBreakdown.slice(0, 6);
  const mixRows = [
    {
      name: 'Ingresos',
      value: analytics.movementMix.income,
      color: CHART_COLOR.income,
    },
    {
      name: 'Egresos',
      value: analytics.movementMix.expense,
      color: CHART_COLOR.expense,
    },
    {
      name: 'Abonos a tarjeta',
      value: analytics.movementMix.cardPaymentIn,
      color: chartSliceColor(1),
    },
    {
      name: 'Pagos a tarjeta',
      value: analytics.movementMix.cardPaymentOut,
      color: chartSliceColor(3),
    },
  ].filter((row) => row.value > 0);

  const hasDailyActivity = analytics.dailyFlow.some(
    (row) => row.inflow > 0 || row.outflow > 0,
  );

  return (
    <RevealGroup
      active={active}
      className="grid grid-cols-[minmax(0,1fr)] gap-5 xl:grid-cols-[minmax(0,2fr)_minmax(280px,0.95fr)]"
    >
      <div className="min-w-0 space-y-5">
        <RevealItem index={0}>
          <GlassCard
            title="Flujo diario"
            subtitle={`Ingresos, egresos y neto acumulado de ${rangePhrase}`}
            icon={TrendingUp}
          >
            {hasDailyActivity ? (
              <>
                <ul className="mb-2 flex flex-wrap gap-x-3 gap-y-1 text-caption text-muted-foreground">
                  {FLOW_LEGEND.map(({ label, color, markerClass }) => (
                    <li key={label} className="flex items-center gap-1.5">
                      <span
                        className={cn('shrink-0', markerClass)}
                        style={{ backgroundColor: color }}
                        aria-hidden
                      />
                      {label}
                    </li>
                  ))}
                </ul>
                <div
                  className="h-64 w-full"
                  role="img"
                  aria-label={`Flujo diario de ${rangePhrase}: ingresos, egresos y neto acumulado`}
                >
                  <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart key={chartKey} data={analytics.dailyFlow}>
                      <CartesianGrid
                        stroke={CHART_COLOR.grid}
                        strokeDasharray="3 3"
                        vertical={false}
                      />
                      <XAxis
                        dataKey="label"
                        tick={CHART_AXIS_TICK}
                        tickLine={false}
                        axisLine={false}
                        interval={DAY_TICK_INTERVAL}
                      />
                      <YAxis
                        tick={CHART_AXIS_TICK}
                        tickLine={false}
                        axisLine={false}
                        width={58}
                        tickFormatter={formatAxisMoney}
                      />
                      <Tooltip
                        content={({ active, payload }) => {
                          const date = payload?.[0]?.payload?.date as string | undefined;
                          return (
                            <ChartTooltip
                              active={active}
                              label={date ? formatDate(date) : undefined}
                              payload={payload?.map((entry) => ({
                                name: String(entry.name ?? ''),
                                value: entry.value as number | string,
                                dataKey: String(entry.dataKey ?? ''),
                              }))}
                            />
                          );
                        }}
                      />
                      <Bar
                        dataKey="inflow"
                        name="Ingresos"
                        fill={FLOW_FILL.inflow}
                        radius={[4, 4, 0, 0]}
                        {...chartMotion}
                      />
                      <Bar
                        dataKey="outflow"
                        name="Egresos"
                        fill={FLOW_FILL.outflow}
                        radius={[4, 4, 0, 0]}
                        {...chartMotion}
                      />
                      <Area
                        type="monotone"
                        dataKey="cumulativeNet"
                        name="Neto acumulado"
                        stroke={FLOW_FILL.cumulative}
                        fill="color-mix(in srgb, var(--status-info) 14%, transparent)"
                        strokeWidth={2}
                        {...chartMotion}
                      />
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>
              </>
            ) : (
              <EmptyChartState message="Sin movimientos para graficar este periodo." />
            )}
          </GlassCard>
        </RevealItem>

        <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-2">
          <RevealItem index={1}>
            <GlassCard
              title="Gasto por categoría"
              subtitle="Las seis con más egresos"
              icon={BarChart3}
              className="h-full"
            >
              {topCategories.length > 0 ? (
                <ul className="space-y-3">
                  {topCategories.map((row, index) => (
                    <li key={row.category}>
                      <div className="mb-1 flex items-center justify-between gap-2">
                        <CategoryLabel
                          name={row.category}
                          icon={row.icon}
                          className="min-w-0 text-xs"
                        />
                        <div className="shrink-0 text-right">
                          <Money
                            value={row.amount}
                            tone="neutral"
                            className="block text-xs font-bold"
                          />
                          <p className="text-caption text-muted-foreground">
                            {row.pct}%
                          </p>
                        </div>
                      </div>
                      <div className="h-1.5 overflow-hidden rounded-full bg-black/[0.06] dark:bg-white/[0.08]">
                        <motion.div
                          key={chartKey}
                          className="h-full rounded-full"
                          style={{ background: chartSliceColor(index) }}
                          initial={{ width: reduceMotion ? `${Math.max(row.pct, 3)}%` : 0 }}
                          animate={{ width: `${Math.max(row.pct, 3)}%` }}
                          transition={{
                            duration: reduceMotion ? 0 : CHART_ANIMATION_MS / 1000,
                            ease: EASE_OUT,
                          }}
                        />
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <EmptyChartState message="No hay egresos categorizados en este periodo." />
              )}
            </GlassCard>
          </RevealItem>

          <RevealItem index={2}>
            <GlassCard
              title="Mezcla de movimientos"
              subtitle="Ingresos, egresos y pagos a tarjeta"
              icon={PieChartIcon}
              className="h-full"
            >
              {mixRows.length > 0 ? (
                <div className="grid items-center gap-3 sm:grid-cols-[160px_1fr]">
                  <div className="h-40" role="img" aria-label="Mezcla de movimientos del periodo">
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart key={chartKey}>
                        <Pie
                          {...chartMotion}
                          data={mixRows}
                          dataKey="value"
                          nameKey="name"
                          innerRadius={42}
                          outerRadius={65}
                          paddingAngle={mixRows.length > 1 ? 2 : 0}
                          stroke="transparent"
                        >
                          {mixRows.map((row) => (
                            <Cell key={row.name} fill={row.color} />
                          ))}
                        </Pie>
                        <Tooltip content={<ChartTooltip />} />
                      </PieChart>
                    </ResponsiveContainer>
                  </div>
                  <ul className="space-y-2">
                    {mixRows.map((row) => (
                      <li
                        key={row.name}
                        className="flex items-center justify-between gap-2 text-xs"
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <span
                            className="h-2 w-2 shrink-0 rounded-full"
                            style={{ backgroundColor: row.color }}
                          />
                          <span className="truncate">{row.name}</span>
                        </span>
                        <Money value={row.value} tone="neutral" className="text-xs" />
                      </li>
                    ))}
                  </ul>
                </div>
              ) : (
                <EmptyChartState message="Sin movimientos para comparar." />
              )}
            </GlassCard>
          </RevealItem>
        </div>
      </div>

      <aside className="min-w-0">
        <RevealItem index={3} className="xl:h-full">
          <GlassCard
            title="Movimientos destacados"
            icon={Star}
            className="xl:h-full"
          >
            <div className="space-y-2">
              <InsightStat
                icon={Activity}
                label="Días con actividad"
                value={`${analytics.activeDays}/${analytics.daysInRange}`}
              />
              {analytics.largestOutflow ? (
                <GlassInset className="px-3 py-2">
                  <p className="mb-1 flex items-center gap-1.5 eyebrow text-muted-foreground">
                    <ArrowUpRight className="h-3.5 w-3.5 text-status-expense" data-icon="inline-start" />
                    Mayor egreso
                  </p>
                  <p
                    className="truncate text-sm font-medium"
                    title={analytics.largestOutflow.description}
                  >
                    {analytics.largestOutflow.description}
                  </p>
                  <Money
                    value={analytics.largestOutflow.amount}
                    tone="neutral"
                    className="block font-bold"
                  />
                </GlassInset>
              ) : null}
              {analytics.largestInflow ? (
                <GlassInset className="px-3 py-2">
                  <p className="mb-1 flex items-center gap-1.5 eyebrow text-muted-foreground">
                    <ArrowDownLeft className="h-3.5 w-3.5 text-status-income" data-icon="inline-start" />
                    Mayor ingreso
                  </p>
                  <p
                    className="truncate text-sm font-medium"
                    title={analytics.largestInflow.description}
                  >
                    {analytics.largestInflow.description}
                  </p>
                  <Money
                    value={analytics.largestInflow.amount}
                    tone="positive"
                    className="block font-bold"
                  />
                </GlassInset>
              ) : null}
              {!analytics.largestOutflow && !analytics.largestInflow ? (
                <EmptyChartState message="Aún no hay movimientos destacados." />
              ) : null}
            </div>
          </GlassCard>
        </RevealItem>
      </aside>
    </RevealGroup>
  );
};

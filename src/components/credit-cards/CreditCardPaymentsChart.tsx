'use client';

import { useMemo, useState, type ReactNode } from 'react';
import Link from 'next/link';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { CheckCircle2, ChevronDown, MoreVertical, Pencil, Trash2, TrendingUp } from 'lucide-react';
import { GlassCard } from '@/components/glass/GlassCard';
import { GlassInset } from '@/components/glass/GlassInset';
import { PageState } from '@/components/glass/PageState';
import { Money } from '@/components/money';
import { CHART_AXIS_TICK, CHART_COLOR } from '@/components/charts/chart-theme';
import { ChartTooltip } from '@/components/charts/chart-tooltip';
import { todayCalendarDate } from '@/lib/calendar-dates';
import {
  buildUpcomingCreditCardPaymentSources,
  buildUpcomingCreditCardPaymentsChart,
  type PaidCardStatement,
  type UpcomingPaymentSourceRow,
  type UpcomingPaymentsChartPoint,
} from '@/lib/finance/credit-card-upcoming-payments-chart';
import type {
  CreditCardInstallmentPlanItem,
  CreditCardPaymentListItem,
  CreditCardScheduledPaymentItem,
  CreditCardStatementPurchaseItem,
} from '@/types/catalog';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { formatAxisMoney } from '@/lib/money';
import { cn, formatCurrency, formatDate } from '@/lib/utils';

type TooltipProps = {
  active?: boolean;
  payload?: Array<{
    name: string;
    value: number;
    payload: UpcomingPaymentsChartPoint;
  }>;
  label?: string;
};

const PaymentsTooltip = ({ active, payload, label }: TooltipProps) => {
  if (!active || !payload?.length) return null;
  const point = payload[0]?.payload;
  if (!point) return null;

  return (
    <ChartTooltip active label={label}>
      {point.paid > 0 ? (
        <p className="font-sans tabular-nums text-status-info">
          Pagos realizados: {formatCurrency(point.paid)}
        </p>
      ) : null}
      {point.msi > 0 ? (
        <p className="font-sans tabular-nums text-foreground">
          Compras a meses: {formatCurrency(point.msi)}
        </p>
      ) : null}
      {point.plans > 0 ? (
        <p className="font-sans tabular-nums text-status-pending">
          Planes a meses: {formatCurrency(point.plans)}
        </p>
      ) : null}
      {point.scheduled > 0 ? (
        <p className="font-sans tabular-nums text-status-pending">
          Pagos programados: {formatCurrency(point.scheduled)}
        </p>
      ) : null}
      {point.pending > 0 ? (
        <p className="mt-1 font-sans tabular-nums text-muted-foreground">
          Por pagar: {formatCurrency(point.pending)}
        </p>
      ) : null}
    </ChartTooltip>
  );
};

/** Months listed before "Ver N más". */
const VISIBLE_MONTHS = 4;

const sourceSubtitle = (row: UpcomingPaymentSourceRow) => {
  if (row.kind === 'msi') return row.subtitle;
  const kind = row.kind === 'plan' ? 'Plan' : 'Programado';
  return row.dueDate ? `${kind} · vence ${formatDate(row.dueDate)}` : kind;
};

const SourceRow = ({
  row,
  scheduled,
  onEdit,
  onDelete,
  onSettle,
}: {
  row: UpcomingPaymentSourceRow;
  scheduled?: CreditCardScheduledPaymentItem;
  onEdit?: (item: CreditCardScheduledPaymentItem) => void;
  onDelete?: (item: CreditCardScheduledPaymentItem) => void;
  onSettle?: (row: UpcomingPaymentSourceRow) => void;
}) => {
  const canSettle = row.purchaseId != null && onSettle != null;
  const body = (
    <>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium" title={row.title}>
          {row.title}
        </span>
        <span className="block text-xs text-muted-foreground">{sourceSubtitle(row)}</span>
      </span>
      <Money value={row.amount} tone="neutral" />
    </>
  );
  const bodyClass = 'flex min-h-11 min-w-0 flex-1 items-center gap-3 py-2 pr-2';

  return (
    <li className="flex items-center">
      {row.fortnightHref ? (
        <Link
          href={row.fortnightHref}
          className={cn(
            bodyClass,
            'rounded-lg transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50',
          )}
        >
          {body}
        </Link>
      ) : (
        <div className={bodyClass}>{body}</div>
      )}
      {canSettle || (scheduled && onEdit && onDelete) ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-11 shrink-0"
              aria-label={`Opciones para ${row.title}`}
            >
              <MoreVertical className="size-4" aria-hidden />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {canSettle ? (
              <DropdownMenuItem onClick={() => onSettle(row)}>
                <CheckCircle2 aria-hidden />
                Ya la terminé de pagar
              </DropdownMenuItem>
            ) : null}
            {scheduled && onEdit && onDelete ? (
              <>
                <DropdownMenuItem onClick={() => onEdit(scheduled)}>
                  <Pencil aria-hidden />
                  Editar
                </DropdownMenuItem>
                <DropdownMenuItem variant="destructive" onClick={() => onDelete(scheduled)}>
                  <Trash2 aria-hidden />
                  Eliminar
                </DropdownMenuItem>
              </>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </li>
  );
};

type Props = {
  paymentHistory: CreditCardPaymentListItem[];
  installmentActivePurchases: CreditCardStatementPurchaseItem[];
  cutoffDay: number;
  dueDay: number;
  paidStatement?: PaidCardStatement | null;
  scheduledPayments?: CreditCardScheduledPaymentItem[];
  installmentPlans?: CreditCardInstallmentPlanItem[];
  ownerQueryString?: string;
  /** Right side of the header: the add menu. */
  actions?: ReactNode;
  onEditScheduled?: (item: CreditCardScheduledPaymentItem) => void;
  onDeleteScheduled?: (item: CreditCardScheduledPaymentItem) => void;
  /** A purchase a meses the user finished paying early. */
  onSettlePurchase?: (row: UpcomingPaymentSourceRow) => void;
};

export const CreditCardPaymentsChart = ({
  paymentHistory,
  installmentActivePurchases,
  cutoffDay,
  dueDay,
  paidStatement,
  scheduledPayments = [],
  installmentPlans = [],
  ownerQueryString = '',
  actions,
  onEditScheduled,
  onDeleteScheduled,
  onSettlePurchase,
}: Props) => {
  const [selectedMonthKey, setSelectedMonthKey] = useState<string | null>(null);
  const [showAllMonths, setShowAllMonths] = useState(false);
  const gridColor = CHART_COLOR.grid;
  const blue = CHART_COLOR.info;
  const amber = CHART_COLOR.pending;
  const amberMuted = 'color-mix(in srgb, var(--status-pending) 35%, transparent)';
  const fromMonthKey = todayCalendarDate().slice(0, 7);

  const chartInput = useMemo(
    () => ({
      paymentHistory,
      installmentActivePurchases,
      cutoffDay,
      dueDay,
      paidStatement,
      scheduledPayments,
      installmentPlans,
      fromMonthKey,
    }),
    [
      paymentHistory,
      installmentActivePurchases,
      cutoffDay,
      dueDay,
      paidStatement,
      scheduledPayments,
      installmentPlans,
      fromMonthKey,
    ],
  );

  const data = useMemo(
    () => buildUpcomingCreditCardPaymentsChart(chartInput),
    [chartInput],
  );

  const sources = useMemo(
    () => buildUpcomingCreditCardPaymentSources(chartInput, ownerQueryString),
    [chartInput, ownerQueryString],
  );

  const pendingMonths = useMemo(
    () => data.filter((point) => point.pending > 0),
    [data],
  );

  const paidScheduled = useMemo(
    () => scheduledPayments.filter((item) => item.status === 'PAID'),
    [scheduledPayments],
  );

  const hasData = data.some((d) => d.paid > 0 || d.pending > 0);
  const lastLabel = data.at(-1)?.label;
  const activeMonthKey =
    selectedMonthKey && pendingMonths.some((m) => m.monthKey === selectedMonthKey)
      ? selectedMonthKey
      : (pendingMonths[0]?.monthKey ?? null);

  const scheduledById = useMemo(() => {
    const map = new Map<number, CreditCardScheduledPaymentItem>();
    for (const item of scheduledPayments) {
      map.set(item.id, item);
    }
    return map;
  }, [scheduledPayments]);

  const handleBarClick = (point: UpcomingPaymentsChartPoint | undefined) => {
    if (!point || point.pending <= 0) return;
    setSelectedMonthKey(point.monthKey);
  };

  // A month picked on the chart stays listed even when it sits past the fold.
  const listedMonths = showAllMonths
    ? pendingMonths
    : pendingMonths.filter(
        (month, index) => index < VISIBLE_MONTHS || month.monthKey === activeMonthKey,
      );
  const hiddenMonths = pendingMonths.length - listedMonths.length;

  return (
    <GlassCard
      icon={TrendingUp}
      title="Cuotas y pagos futuros"
      subtitle={
        hasData && lastLabel ? `Este mes hasta ${lastLabel}` : 'MSI, planes y pagos programados'
      }
      actions={actions}
    >
      <div className="space-y-4">
        {!hasData ? (
          <PageState
            kind="empty"
            inCard
            title="Sin pagos pendientes"
            description="No hay cuotas ni pagos programados desde este mes."
          />
        ) : (
          <>
            <div className="h-52 w-full min-w-0">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={data}
                  margin={{ top: 8, right: 8, left: 0, bottom: 0 }}
                >
                  <CartesianGrid
                    strokeDasharray="3 3"
                    stroke={gridColor}
                    vertical={false}
                  />
                  <XAxis
                    dataKey="label"
                    tick={CHART_AXIS_TICK}
                    tickLine={false}
                    axisLine={{ stroke: gridColor }}
                  />
                  <YAxis
                    tick={CHART_AXIS_TICK}
                    tickLine={false}
                    axisLine={false}
                    width={44}
                    tickFormatter={formatAxisMoney}
                  />
                  <Tooltip
                    content={<PaymentsTooltip />}
                    cursor={{ fill: gridColor }}
                  />
                  <Legend
                    formatter={(value) => (
                      <span className="text-muted-foreground">
                        {value === 'paid' ? 'Pagos realizados' : 'Por pagar'}
                      </span>
                    )}
                    wrapperStyle={{ fontSize: 11, paddingTop: 4 }}
                  />
                  <Bar
                    dataKey="paid"
                    name="paid"
                    fill={blue}
                    radius={[4, 4, 0, 0]}
                  />
                  <Bar
                    dataKey="pending"
                    name="pending"
                    fill={amber}
                    radius={[4, 4, 0, 0]}
                    cursor="pointer"
                  >
                    {data.map((point) => (
                      <Cell
                        key={point.monthKey}
                        fill={
                          !activeMonthKey || point.monthKey === activeMonthKey
                            ? amber
                            : amberMuted
                        }
                        onClick={() => handleBarClick(point)}
                      />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>

            {pendingMonths.length > 0 ? (
              <div>
                <ul className="divide-y divide-border/40">
                  {listedMonths.map((month) => {
                    const isActive = month.monthKey === activeMonthKey;
                    return (
                      <li key={month.monthKey}>
                        <button
                          type="button"
                          className={cn(
                            'flex min-h-11 w-full items-center justify-between gap-3 rounded-lg px-2 text-left text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50',
                            isActive ? 'bg-primary/10' : 'hover:bg-muted/40',
                          )}
                          onClick={() => setSelectedMonthKey(month.monthKey)}
                          aria-expanded={isActive}
                        >
                          <span className="font-medium capitalize text-foreground">
                            {month.label}
                          </span>
                          <span className="flex shrink-0 items-center gap-2">
                            <Money value={month.pending} tone="neutral" />
                            <ChevronDown
                              className={cn(
                                'size-4 text-muted-foreground transition-transform motion-reduce:transition-none',
                                isActive && 'rotate-180',
                              )}
                              aria-hidden
                            />
                          </span>
                        </button>
                        {isActive ? (
                          <ul className="divide-y divide-border/40 pl-2">
                            {sources
                              .filter((row) => row.monthKey === month.monthKey)
                              .map((row) => (
                                <SourceRow
                                  key={row.id}
                                  row={row}
                                  scheduled={
                                    row.scheduledPaymentId != null
                                      ? scheduledById.get(row.scheduledPaymentId)
                                      : undefined
                                  }
                                  onEdit={onEditScheduled}
                                  onDelete={onDeleteScheduled}
                                  onSettle={onSettlePurchase}
                                />
                              ))}
                          </ul>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
                {pendingMonths.length > VISIBLE_MONTHS && (hiddenMonths > 0 || showAllMonths) ? (
                  <Button
                    type="button"
                    variant="outline"
                    className="mt-3 h-11 w-full rounded-xl"
                    aria-expanded={showAllMonths}
                    onClick={() => setShowAllMonths((value) => !value)}
                  >
                    {showAllMonths ? 'Ver menos' : `Ver ${hiddenMonths} más`}
                  </Button>
                ) : null}
              </div>
            ) : null}

            {paidScheduled.length > 0 ? (
              <GlassInset as="details" className="px-3 py-0">
                <summary className="flex min-h-11 cursor-pointer items-center text-xs font-medium text-muted-foreground">
                  {paidScheduled.length} cuota
                  {paidScheduled.length === 1 ? '' : 's'} cubierta
                  {paidScheduled.length === 1 ? '' : 's'}
                </summary>
                <ul className="space-y-1 pb-3">
                  {paidScheduled.map((item) => (
                    <li
                      key={item.id}
                      className="flex justify-between gap-2 text-xs text-muted-foreground"
                    >
                      <span className="truncate">
                        {item.label ?? 'Pago programado'} ·{' '}
                        {formatDate(item.dueDate)}
                      </span>
                      <span className="font-sans tabular-nums">
                        {formatCurrency(item.amount)}
                      </span>
                    </li>
                  ))}
                </ul>
              </GlassInset>
            ) : null}
          </>
        )}
      </div>
    </GlassCard>
  );
};

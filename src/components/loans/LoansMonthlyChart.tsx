'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { ChartLine } from 'lucide-react';
import { MONEY_CLASS } from '@/components/loans/loan-look';
import { monthYearLong, plural } from '@/components/loans/loan-text';
import { MONTHLY_LIQUID_PANEL_CLASS } from '@/components/monthly/monthly-panel-shell';
import { SectionHeader } from '@/components/section-header';
import { formatMonthShort } from '@/lib/calendar-dates';
import {
  findBiggestDrop,
  pickMonthLabels,
  type LenderGroup,
  type LoanMonth,
} from '@/lib/finance/loans-overview';
import { fadeColor, getLenderColor } from '@/lib/ui/lender-color';
import { cn, formatCurrency } from '@/lib/utils';

const BAR_AREA = 96;
const DEFAULT_WIDTH = 320;
/** Below this share of columns to its right, the flag opens to the left. */
const FLAG_ROOM = 0.4;
const FLAG_TEXT = 18;

const FULL_BAR = 'linear-gradient(180deg, #8b5cf6, #3a37fc)';

type LoansMonthlyChartProps = {
  months: readonly LoanMonth[];
  /** When only one lender is open the bars show its part. */
  focused: LenderGroup | null;
  hasOverdue: boolean;
  className?: string;
};

/** What is paid each month until the last loan ends. */
export const LoansMonthlyChart = ({
  months,
  focused,
  hasOverdue,
  className,
}: LoansMonthlyChartProps) => {
  const [selectedMonth, setSelectedMonth] = useState<string | null>(null);
  const [width, setWidth] = useState(DEFAULT_WIDTH);
  const areaRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const area = areaRef.current;
    if (!area) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setWidth(entry.contentRect.width);
    });
    observer.observe(area);
    return () => observer.disconnect();
  }, []);

  const drop = useMemo(() => findBiggestDrop(months), [months]);
  if (months.length === 0) return null;

  const count = months.length;
  const columnWidth = width / count;
  const gap = columnWidth >= 14 ? 4 : columnWidth >= 7 ? 2 : 1;
  // Until a month is chosen: this month, or the first one with a payment to the open lender.
  const selected = Math.max(
    0,
    months.findIndex((row) =>
      selectedMonth
        ? row.month === selectedMonth
        : !focused || (row.byLender[focused.key] ?? 0) > 0,
    ),
  );
  const current = months[selected]!;
  const highest = Math.max(...months.map((row) => row.amount), 1);
  const heightOf = (amount: number) =>
    amount > 0 ? Math.max(3, Math.round((amount / highest) * BAR_AREA)) : 0;
  const shownDrop = focused ? null : drop;
  const labels = pickMonthLabels(months, { selected, drop: shownDrop, columnWidth });
  const color = focused ? getLenderColor(focused.name, focused.providerIconKey) : null;
  const focusedAmount = (row: LoanMonth) =>
    focused ? (row.byLender[focused.key] ?? 0) : row.amount;
  const isJanuary = (row: LoanMonth) => row.month.endsWith('-01');
  const firstJanuary = months.findIndex((row, index) => index > 0 && isJanuary(row));
  const hidesFirstYear = firstJanuary > 0 && firstJanuary * columnWidth < 34;
  const left = (index: number) => `${(index / count) * 100}%`;

  const lenderCount = Object.keys(current.byLender).length;
  const scope =
    selected === 0 && hasOverdue
      ? 'Incluye lo vencido'
      : lenderCount === 0
        ? 'Sin pagos este mes'
        : `Entre ${plural(lenderCount, 'prestamista', 'prestamistas')}`;

  // The flag stands on the month of the drop and clears the bars its text covers.
  const flagLeft = shownDrop != null && (count - shownDrop) / count < FLAG_ROOM;
  const flagBottom = shownDrop == null ? 0 : heightOf(months[shownDrop]!.amount) + 3;
  const flagTop =
    shownDrop == null
      ? 0
      : Math.max(
          flagBottom,
          ...months
            .filter((_, index) =>
              flagLeft
                ? index <= shownDrop && index > shownDrop - (130 / width) * count
                : index >= shownDrop,
            )
            .map((row) => heightOf(row.amount)),
        ) + FLAG_TEXT;

  return (
    <section
      aria-label="Lo que pagas cada mes"
      className={cn(MONTHLY_LIQUID_PANEL_CLASS, 'p-3 xl:p-4', className)}
    >
      <SectionHeader
        icon={ChartLine}
        title={focused ? `Lo que pagas a ${focused.name}` : 'Lo que pagas cada mes'}
        subtitle={
          focused ? (
            <>
              <span className="xl:hidden">De {formatCurrency(current.amount)} en total</span>
              <span className="max-xl:hidden">
                {focused.endYmd ? `Termina en ${monthYearLong(focused.endYmd)}` : null}
              </span>
            </>
          ) : (
            scope
          )
        }
        actions={
          <div className="text-right" aria-live="polite">
            <p className={cn('text-lg leading-tight font-bold', MONEY_CLASS)}>
              {formatCurrency(focusedAmount(current))}
            </p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {monthYearLong(current.month)}
            </p>
          </div>
        }
      />
      <div
        ref={areaRef}
        className="relative mt-3.5 flex items-end"
        style={{ height: BAR_AREA + FLAG_TEXT + 42 }}
      >
        {months.map((row, index) => {
          const [year, month] = row.month.split('-').map(Number) as [number, number];
          const isSelected = index === selected;
          const total = heightOf(row.amount);
          const part = focused ? heightOf(focusedAmount(row)) : 0;
          const showsYear =
            (index === 0 && !hidesFirstYear) || (index > 0 && isJanuary(row));
          return (
            <button
              key={row.month}
              type="button"
              aria-pressed={isSelected}
              aria-label={`${monthYearLong(row.month)}, ${formatCurrency(focusedAmount(row))}`}
              onClick={() => setSelectedMonth(row.month)}
              className="group flex h-full min-w-0 flex-1 basis-0 flex-col justify-end rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
              style={{ paddingInline: gap / 2 }}
            >
              <span
                className={cn(
                  'block rounded-t-md rounded-b-[3px] transition-[height] duration-300 motion-reduce:transition-none',
                  focused
                    ? 'bg-muted-foreground/40 dark:bg-muted-foreground/50'
                    : !isSelected &&
                        'bg-linear-to-b from-[#8b5cf6]/45 to-[#3a37fc]/40 group-hover:from-[#8b5cf6]/65 group-hover:to-[#3a37fc]/60',
                )}
                style={{
                  height: Math.max(0, total - part),
                  ...(isSelected && !focused
                    ? {
                        backgroundImage: FULL_BAR,
                        boxShadow: '0 0 10px -1px rgb(58 55 252 / 0.7)',
                      }
                    : null),
                }}
              />
              {part > 0 && color ? (
                <span
                  className="mt-0.5 block rounded-[2px] transition-[height] duration-300 motion-reduce:transition-none"
                  style={{
                    height: part,
                    backgroundImage: `linear-gradient(180deg, ${color}, ${fadeColor(color, 0.75)})`,
                  }}
                />
              ) : null}
              <span
                className={cn(
                  'flex h-6 shrink-0 justify-center pt-1.5 text-caption leading-[1.125rem] whitespace-nowrap',
                  isSelected ? 'font-bold text-foreground' : 'font-medium text-muted-foreground',
                )}
              >
                {labels.has(index) ? formatMonthShort(month) : null}
              </span>
              <span
                className={cn(
                  'flex h-4 shrink-0 justify-center text-caption leading-4 whitespace-nowrap tabular-nums',
                  index > 0 ? 'font-semibold text-foreground' : 'font-medium text-muted-foreground',
                )}
              >
                {showsYear ? year : null}
              </span>
            </button>
          );
        })}
        {months.map((row, index) =>
          index > 0 && isJanuary(row) ? (
            <span
              key={row.month}
              aria-hidden
              className="pointer-events-none absolute bottom-10 w-px bg-muted-foreground"
              style={{
                left: left(index),
                height: heightOf(months[index - 1]!.amount) + 10,
              }}
            />
          ) : null,
        )}
        {shownDrop != null ? (
          <span
            className={cn(
              'pointer-events-none absolute border-foreground text-xs leading-4 font-semibold whitespace-nowrap tabular-nums',
              flagLeft ? 'border-r-2 pr-1.5' : 'border-l-2 pl-1.5',
            )}
            style={{
              bottom: 40 + flagBottom,
              height: Math.max(FLAG_TEXT, flagTop - flagBottom),
              ...(flagLeft
                ? { right: `${((count - shownDrop - 1) / count) * 100}%` }
                : { left: left(shownDrop) }),
            }}
          >
            Baja a {formatCurrency(months[shownDrop]!.amount)}
          </span>
        ) : null}
      </div>
      {focused?.endYmd ? (
        <p className="mt-2.5 border-t border-border/60 pt-3 text-sm xl:hidden dark:border-white/10">
          Termina en {monthYearLong(focused.endYmd)}
        </p>
      ) : null}
    </section>
  );
};

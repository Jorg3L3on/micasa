'use client';

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  CreditCard,
  HandCoins,
  Receipt,
  RefreshCw,
  type LucideIcon,
} from 'lucide-react';
import { Money } from '@/components/money';
import { SectionHeader } from '@/components/section-header';
import {
  GLASS_TAB_TRACK_CLASS,
  MONTHLY_LIQUID_PANEL_CLASS,
} from '@/components/monthly/monthly-panel-shell';
import { EASE_OUT, SPRING_PRESS } from '@/components/motion/ease';
import { Tooltip } from '@/components/motion/tooltip';
import {
  OVERLAY_GROUPED_CARD_CLASS,
  OverlayHint,
  OverlayListRow,
} from '@/components/overlay/overlay-form';
import { ResponsiveOverlay } from '@/components/overlay/responsive-overlay';
import { SegmentedControl } from '@/components/segmented-control';
import { Button } from '@/components/ui/button';
import { useFinanceContext } from '@/context/finance-context';
import { useIsMobile } from '@/hooks/use-mobile';
import {
  addCalendarDays,
  formatMonthPhrase,
  formatMonthTitle,
  formatWallClockDateRange,
} from '@/lib/calendar-dates';
import { clientFetchFromApi } from '@/lib/api/client-fetch';
import {
  getCreatedMonths,
  type CreatedMonth,
} from '@/lib/api/fortnights';
import {
  defaultSelectedDayInWindow,
  fortnightRefForWindow,
  isWindowFullyCreated,
  monthBounds,
  neighborWindow,
  panelAnchoredWindow,
  pendingDatesFromCalendarItems,
  resolveInitialWindow,
  resolvePanelWindow,
  type CalendarFortnightPeriod,
  type CalendarViewMode,
  type CalendarWindowBounds,
  windowMonths,
  itemsForCalendarDate,
} from '@/lib/finance/payments-calendar';
import { getDaysInCalendarMonth } from '@/lib/fortnight-calendar';
import { useHoverCapable } from '@/lib/hooks/use-hover-capable';
import {
  AURA_TONE_HEX,
  getDueRowTone,
  hexWithAlpha,
} from '@/lib/ui/aura-palette';
import { cn, formatCurrency } from '@/lib/utils';
import type {
  PaymentsCalendarItem,
  PaymentsCalendarItemType,
  PaymentsCalendarResult,
} from '@/types/payments-calendar';

const MAX_PENDING_DOTS = 3;

type DayUrgency = 'overdue' | 'soon' | 'later';

const DAY_URGENCY_LEGEND: Array<{ urgency: DayUrgency; label: string }> = [
  { urgency: 'overdue', label: 'Vencido' },
  { urgency: 'soon', label: 'Próximos 7 días' },
  { urgency: 'later', label: 'Más adelante' },
];

const ymdToUtcMs = (ymd: string): number => {
  const [y, m, d] = ymd.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
};

const daysBetweenYmd = (fromYmd: string, toYmd: string): number =>
  Math.round((ymdToUtcMs(toYmd) - ymdToUtcMs(fromYmd)) / 86_400_000);

const getDayUrgency = (ymd: string, todayYmd: string): DayUrgency => {
  const tone = getDueRowTone('pending', daysBetweenYmd(todayYmd, ymd));
  if (tone === 'destructive') return 'overdue';
  if (tone === 'amber') return 'soon';
  return 'later';
};

/** Tinted hex for urgent days; null keeps the neutral glass tile. */
const URGENCY_HEX: Record<DayUrgency, string | null> = {
  overdue: AURA_TONE_HEX.destructive,
  soon: AURA_TONE_HEX.amber,
  later: null,
};

const GLASS_DOT_COLOR = 'color-mix(in srgb, var(--foreground) 55%, transparent)';

const GLASS_TOP_HIGHLIGHT =
  'inset 0 1px 0 color-mix(in srgb, white 16%, transparent)';

const glassFill = (hot: boolean): string => {
  const top = hot ? 16 : 12;
  const bottom = hot ? 8 : 5;
  return `linear-gradient(180deg, color-mix(in srgb, var(--foreground) ${top}%, transparent), color-mix(in srgb, var(--foreground) ${bottom}%, transparent))`;
};

/**
 * Every pending day is a neutral glass tile that reads as a button (fill +
 * 1px border); urgency only tints a bottom glow and the dots. Low-alpha
 * amber/red fills turn muddy brown on navy.
 */
const pendingCellStyle = (
  urgency: DayUrgency,
  hot: boolean,
): { background: string; boxShadow: string } => {
  const hex = URGENCY_HEX[urgency];
  const edge = hot ? 34 : 24;
  const glow = hex
    ? `radial-gradient(120% 90% at 50% 120%, ${hexWithAlpha(hex, hot ? 0.5 : 0.34)}, transparent 70%), `
    : '';
  return {
    background: `${glow}${glassFill(hot)}`,
    boxShadow: `inset 0 0 0 1px color-mix(in srgb, var(--foreground) ${edge}%, transparent), ${GLASS_TOP_HIGHLIGHT}`,
  };
};

const WEEKDAY_LABELS = ['lu', 'ma', 'mi', 'ju', 'vi', 'sá', 'do'] as const;

const VIEW_MODE_OPTIONS = [
  { value: 'week', label: 'Semanal' },
  { value: 'fortnight', label: 'Quincenal' },
  { value: 'month', label: 'Mensual' },
] as const;

type MonthlyPaymentsCalendarProps = {
  /** Panel financiero year: the calendar opens on this month. */
  year: number;
  /** Panel financiero month: the calendar opens on this month. */
  month: number;
  /** Panel quincena: the Quincenal view opens on it and follows changes. */
  period: CalendarFortnightPeriod;
  /** SSR / panel items for the Panel month (hydration). */
  items: PaymentsCalendarItem[];
  todayYmd: string;
  /** Incremented by the panel on in-place refresh; re-fetches the viewed window. */
  refreshNonce?: number;
  className?: string;
};

const ymdFromParts = (year: number, month: number, day: number): string =>
  `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

const parseYmdParts = (
  ymd: string,
): { year: number; month: number; day: number } => {
  const [year, month, day] = ymd.split('-').map(Number);
  return { year, month, day };
};

const WEEKDAY_TITLES = [
  'Domingo',
  'Lunes',
  'Martes',
  'Miércoles',
  'Jueves',
  'Viernes',
  'Sábado',
] as const;

/** "Lunes, 28 de diciembre" */
const formatDayHeading = (ymd: string): string => {
  const { month, day } = parseYmdParts(ymd);
  const weekday = WEEKDAY_TITLES[new Date(ymdToUtcMs(ymd)).getUTCDay()];
  return `${weekday}, ${day} de ${formatMonthPhrase(month)}`;
};

/** "Pagos del 28 de diciembre" */
const formatDaySheetTitle = (ymd: string): string => {
  const { month, day } = parseYmdParts(ymd);
  return `Pagos del ${day} de ${formatMonthPhrase(month)}`;
};

const formatFortnightTitle = (bounds: CalendarWindowBounds): string => {
  const ref = fortnightRefForWindow(bounds);
  const ordinal = ref.period === 'FIRST' ? '1ª' : '2ª';
  return `${ordinal} quincena · ${formatWallClockDateRange(bounds.startYmd, bounds.endYmd)}`;
};

/** "Pago tarjeta: Tarjeta digital" says the same word twice next to its type. */
const calendarItemName = (name: string): string =>
  name.replace(/^Pago tarjeta:?\s+(?=Tarjeta\b)/i, '');

const CURRENT_WINDOW_LABEL_BY_MODE: Record<CalendarViewMode, string> = {
  week: 'Ir a la semana actual',
  fortnight: 'Ir a la quincena actual',
  month: 'Ir al mes actual',
};

const formatWindowTitle = (
  mode: CalendarViewMode,
  bounds: CalendarWindowBounds,
): string => {
  if (mode === 'week') return formatWallClockDateRange(bounds.startYmd, bounds.endYmd);
  if (mode === 'fortnight') return formatFortnightTitle(bounds);
  const { year, month } = parseYmdParts(bounds.startYmd);
  return `${formatMonthTitle(month)} ${year}`;
};

type DayCellModel = {
  day: number;
  ymd: string;
  count: number;
};

const countByDate = (
  items: PaymentsCalendarItem[],
): Map<string, number> => {
  const byDate = new Map<string, number>();
  for (const item of items) {
    byDate.set(item.date, (byDate.get(item.date) ?? 0) + 1);
  }
  return byDate;
};

const buildMonthCells = (
  year: number,
  month: number,
  byDate: Map<string, number>,
): Array<DayCellModel | null> => {
  const daysInMonth = getDaysInCalendarMonth(year, month);
  const firstDow = (new Date(year, month - 1, 1).getDay() + 6) % 7;
  const cells: Array<DayCellModel | null> = [];
  for (let i = 0; i < firstDow; i += 1) cells.push(null);
  for (let day = 1; day <= daysInMonth; day += 1) {
    const ymd = ymdFromParts(year, month, day);
    cells.push({ day, ymd, count: byDate.get(ymd) ?? 0 });
  }
  while (cells.length % 7 !== 0) cells.push(null);
  return cells;
};

const buildWindowCells = (
  mode: CalendarViewMode,
  bounds: CalendarWindowBounds,
  items: PaymentsCalendarItem[],
): Array<DayCellModel | null> => {
  const byDate = countByDate(items);

  if (mode === 'month') {
    const { year, month } = parseYmdParts(bounds.startYmd);
    return buildMonthCells(year, month, byDate);
  }

  if (mode === 'week') {
    const cells: DayCellModel[] = [];
    let cursor = bounds.startYmd;
    while (cursor <= bounds.endYmd) {
      const day = Number(cursor.slice(8, 10));
      cells.push({ day, ymd: cursor, count: byDate.get(cursor) ?? 0 });
      cursor = addCalendarDays(cursor, 1);
    }
    return cells;
  }

  // Fortnight: Monday-first padding like the month grid.
  const { year, month, day } = parseYmdParts(bounds.startYmd);
  const firstDow = (new Date(year, month - 1, day).getDay() + 6) % 7;
  const cells: Array<DayCellModel | null> = [];
  for (let i = 0; i < firstDow; i += 1) cells.push(null);
  let cursor = bounds.startYmd;
  while (cursor <= bounds.endYmd) {
    const d = Number(cursor.slice(8, 10));
    cells.push({ day: d, ymd: cursor, count: byDate.get(cursor) ?? 0 });
    cursor = addCalendarDays(cursor, 1);
  }
  while (cells.length % 7 !== 0) cells.push(null);
  return cells;
};

const CALENDAR_ITEM_ICON: Record<PaymentsCalendarItemType, LucideIcon> = {
  expense: Receipt,
  loan: HandCoins,
  revolving: CreditCard,
  msi: CreditCard,
  template: RefreshCw,
};

const pluralDays = (days: number): string =>
  `${days} ${days === 1 ? 'día' : 'días'}`;

/** "3 pagos pendientes, vencen mañana" */
const dayStatusLabel = (
  count: number,
  ymd: string,
  todayYmd: string,
): string => {
  const daysLeft = daysBetweenYmd(todayYmd, ymd);
  const one = count === 1;
  const payments = one ? '1 pago pendiente' : `${count} pagos pendientes`;
  if (daysLeft < 0) {
    return `${payments}, ${one ? 'venció' : 'vencieron'} hace ${pluralDays(-daysLeft)}`;
  }
  const when =
    daysLeft === 0
      ? 'hoy'
      : daysLeft === 1
        ? 'mañana'
        : `en ${pluralDays(daysLeft)}`;
  return `${payments}, ${one ? 'vence' : 'vencen'} ${when}`;
};

/** Largest known amounts first; unknown amounts last. */
const sortDayItems = (items: PaymentsCalendarItem[]): PaymentsCalendarItem[] =>
  [...items].sort((a, b) => {
    if (a.amount == null || b.amount == null) {
      return a.amount == null ? (b.amount == null ? 0 : 1) : -1;
    }
    return b.amount - a.amount;
  });

const DaySheetBody = ({
  ymd,
  items,
  todayYmd,
}: {
  ymd: string;
  items: PaymentsCalendarItem[];
  todayYmd: string;
}) => {
  const urgency = getDayUrgency(ymd, todayYmd);
  const sortedItems = sortDayItems(items);
  const total = items.reduce((sum, item) => sum + (item.amount ?? 0), 0);
  const hasUnknownAmount = items.some((item) => item.amount == null);

  return (
    <div className="flex flex-col gap-3">
      <OverlayHint role="status" className="flex items-center gap-1.5">
        <span
          className="block size-1.5 shrink-0 rounded-full"
          style={{ backgroundColor: URGENCY_HEX[urgency] ?? GLASS_DOT_COLOR }}
          aria-hidden
        />
        {dayStatusLabel(items.length, ymd, todayYmd)}
      </OverlayHint>

      <div className={OVERLAY_GROUPED_CARD_CLASS}>
        <div className="flex min-h-11 items-center justify-between gap-3 px-3 py-2">
          <span className="text-sm text-muted-foreground">Total por pagar</span>
          <Money value={total} size="row" tone="neutral" />
        </div>
        {sortedItems.map((item) => {
          const Icon = CALENDAR_ITEM_ICON[item.type];
          return (
            <OverlayListRow
              key={`${item.type}-${item.sourceId}-${item.date}`}
              icon={<Icon />}
              title={calendarItemName(item.name)}
              subtitle={item.typeLabel}
              trailing={
                item.amount != null ? (
                  <Money value={item.amount} size="row" tone="neutral" />
                ) : (
                  <span className="text-sm text-muted-foreground">
                    Falta el monto
                  </span>
                )
              }
            />
          );
        })}
      </div>

      {hasUnknownAmount ? (
        <OverlayHint>
          El total no incluye los pagos a los que les falta el monto.
        </OverlayHint>
      ) : null}

      {items.some((item) => item.type !== 'template') ? (
        <OverlayHint>
          Aquí solo consultas. Para registrar un pago, búscalo en el Panel, en
          «Gastos de la quincena».
        </OverlayHint>
      ) : null}
      {items.some((item) => item.type === 'template') ? (
        <OverlayHint>
          Los gastos fijos de esta lista aún no están en su quincena. Para
          agregarlos, abre el menú ⋯ del Panel y elige «Regenerar desde
          plantillas».
        </OverlayHint>
      ) : null}
    </div>
  );
};

export const MonthlyPaymentsCalendar = ({
  year,
  month,
  period,
  items: initialItems,
  todayYmd,
  refreshNonce = 0,
  className,
}: MonthlyPaymentsCalendarProps) => {
  const { context } = useFinanceContext();
  const canHover = useHoverCapable();
  const isMobile = useIsMobile();
  const reduce = useReducedMotion();
  /**
   * Hover-capable md+: tooltip on hover.
   * Mobile or touch-only: Sheet on day tap only when the day has pendientes.
   */
  const showHoverTip = canHover && !isMobile;
  const opensDaySheet = !showHoverTip;
  const tooltipId = useId();
  const gridRef = useRef<HTMLDivElement>(null);

  const panelAnchor = useMemo(
    () => ({ year, month, period, todayYmd }),
    [year, month, period, todayYmd],
  );
  const [initialWeek] = useState<CalendarWindowBounds>(() =>
    panelAnchoredWindow('week', panelAnchor),
  );
  const [viewMode, setViewMode] = useState<CalendarViewMode>('week');
  const [windowBounds, setWindowBounds] =
    useState<CalendarWindowBounds>(initialWeek);
  const [items, setItems] = useState(initialItems);
  const [createdMonths, setCreatedMonths] = useState<CreatedMonth[] | null>(
    null,
  );
  const [loadingMonth, setLoadingMonth] = useState(false);
  const [loadingBounds, setLoadingBounds] =
    useState<CalendarWindowBounds | null>(null);
  /** Window that did not load; the grid still shows the one before it. */
  const [failedBounds, setFailedBounds] =
    useState<CalendarWindowBounds | null>(null);
  const [hoverYmd, setHoverYmd] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);

  const [selectedYmd, setSelectedYmd] = useState(() =>
    defaultSelectedDayInWindow({
      startYmd: initialWeek.startYmd,
      endYmd: initialWeek.endYmd,
      todayYmd,
      pendingDates: pendingDatesFromCalendarItems(initialItems),
    }),
  );

  const cells = useMemo(
    () => buildWindowCells(viewMode, windowBounds, items),
    [viewMode, windowBounds, items],
  );

  const dayItems = useMemo(
    () => itemsForCalendarDate(items, selectedYmd),
    [items, selectedYmd],
  );

  const hoverItems = useMemo(
    () => (hoverYmd ? itemsForCalendarDate(items, hoverYmd) : []),
    [hoverYmd, items],
  );

  const hoverTotal = useMemo(
    () =>
      hoverItems.reduce(
        (sum, item) => sum + (item.amount != null ? item.amount : 0),
        0,
      ),
    [hoverItems],
  );

  const periodTitle = useMemo(
    () => formatWindowTitle(viewMode, loadingBounds ?? windowBounds),
    [viewMode, loadingBounds, windowBounds],
  );
  const pendingInWindow = useMemo(
    () => cells.reduce((total, cell) => total + (cell?.count ?? 0), 0),
    [cells],
  );

  const prevWindow = useMemo(
    () =>
      createdMonths
        ? neighborWindow(viewMode, windowBounds, -1, createdMonths)
        : null,
    [createdMonths, viewMode, windowBounds],
  );
  const nextWindow = useMemo(
    () =>
      createdMonths
        ? neighborWindow(viewMode, windowBounds, 1, createdMonths)
        : null,
    [createdMonths, viewMode, windowBounds],
  );

  const applyWindowData = useCallback(
    (bounds: CalendarWindowBounds, nextItems: PaymentsCalendarItem[]) => {
      const pending = pendingDatesFromCalendarItems(nextItems);
      setFailedBounds(null);
      setWindowBounds(bounds);
      setItems(nextItems);
      setHoverYmd(null);
      setSheetOpen(false);
      setSelectedYmd(
        defaultSelectedDayInWindow({
          startYmd: bounds.startYmd,
          endYmd: bounds.endYmd,
          todayYmd,
          pendingDates: pending,
        }),
      );
    },
    [todayYmd],
  );

  const fetchMonth = useCallback(
    async (targetYear: number, targetMonth: number) => {
      const mm = String(targetMonth).padStart(2, '0');
      return clientFetchFromApi<PaymentsCalendarResult>(
        `/api/monthly/${targetYear}/${mm}/payments-calendar`,
        undefined,
        context,
      );
    },
    [context],
  );

  const fetchWindow = useCallback(
    async (bounds: CalendarWindowBounds) => {
      const months = windowMonths(bounds.startYmd, bounds.endYmd);
      const results = await Promise.all(
        months.map((m) => fetchMonth(m.year, m.month)),
      );
      return results.flatMap((result) => result.items);
    },
    [fetchMonth],
  );

  const navigateToWindow = useCallback(
    async (bounds: CalendarWindowBounds) => {
      setLoadingMonth(true);
      setLoadingBounds(bounds);
      try {
        const nextItems = await fetchWindow(bounds);
        applyWindowData(bounds, nextItems);
      } catch (error) {
        console.error('Error loading payments calendar window:', error);
        setFailedBounds(bounds);
      } finally {
        setLoadingMonth(false);
        setLoadingBounds(null);
      }
    },
    [applyWindowData, fetchWindow],
  );

  useEffect(() => {
    // id 0 is the provider's placeholder before the owner is known: wait for it.
    if (context.id <= 0) return;
    let cancelled = false;
    void getCreatedMonths(context)
      .then((list) => {
        if (!cancelled) setCreatedMonths(list);
      })
      .catch(() => {
        if (!cancelled) setCreatedMonths([]);
      });
    return () => {
      cancelled = true;
    };
  }, [context]);

  const initialWindowResolvedRef = useRef(false);
  useEffect(() => {
    if (!createdMonths || initialWindowResolvedRef.current) return;
    initialWindowResolvedRef.current = true;

    if (
      !isWindowFullyCreated(
        initialWeek.startYmd,
        initialWeek.endYmd,
        createdMonths,
      )
    ) {
      setViewMode('month');
      applyWindowData(monthBounds(year, month), initialItems);
      return;
    }

    // The server sent the viewed month; fetch only the other month the week spans.
    const otherMonths = windowMonths(
      initialWeek.startYmd,
      initialWeek.endYmd,
    ).filter((m) => m.year !== year || m.month !== month);
    if (otherMonths.length === 0) return;
    setLoadingMonth(true);
    setLoadingBounds(initialWeek);
    void Promise.all(otherMonths.map((m) => fetchMonth(m.year, m.month)))
      .then((results) => {
        applyWindowData(initialWeek, [
          ...initialItems,
          ...results.flatMap((result) => result.items),
        ]);
      })
      .catch((error) => {
        console.error('Error loading payments calendar window:', error);
        setFailedBounds(initialWeek);
      })
      .finally(() => {
        setLoadingMonth(false);
        setLoadingBounds(null);
      });
  }, [
    applyWindowData,
    createdMonths,
    fetchMonth,
    initialItems,
    initialWeek,
    month,
    year,
  ]);

  const windowRef = useRef(windowBounds);
  windowRef.current = windowBounds;
  useEffect(() => {
    if (refreshNonce === 0) return;
    const bounds = windowRef.current;
    let cancelled = false;
    setLoadingMonth(true);
    void fetchWindow(bounds)
      .then((nextItems) => {
        if (cancelled) return;
        applyWindowData(bounds, nextItems);
      })
      .catch((error) => {
        console.error('Error refreshing payments calendar:', error);
        if (!cancelled) setFailedBounds(bounds);
      })
      .finally(() => {
        if (!cancelled) setLoadingMonth(false);
      });
    return () => {
      cancelled = true;
    };
  }, [refreshNonce, fetchWindow, applyWindowData]);

  useEffect(() => {
    if (!opensDaySheet) setSheetOpen(false);
  }, [opensDaySheet]);

  const selectDay = useCallback(
    (ymd: string) => {
      setSelectedYmd(ymd);
      // Sheet only when the day has pending payments — empty days
      // just update selection so taps stay light.
      if (opensDaySheet && itemsForCalendarDate(items, ymd).length > 0) {
        setSheetOpen(true);
      }
    },
    [opensDaySheet, items],
  );

  const handleViewModeChange = useCallback(
    (nextValue: string) => {
      const nextMode = nextValue as CalendarViewMode;
      if (nextMode === viewMode || !createdMonths) return;

      const resolved = resolvePanelWindow(nextMode, panelAnchor, createdMonths);
      if (!resolved) {
        // No valid week/fortnight under created-months rule — stay Mensual.
        return;
      }

      setViewMode(nextMode);
      void navigateToWindow(resolved);
    },
    [createdMonths, navigateToWindow, panelAnchor, viewMode],
  );

  // Quincenal follows the Panel's quincena toggle; other views keep their range.
  const lastPeriodRef = useRef(period);
  useEffect(() => {
    if (lastPeriodRef.current === period) return;
    lastPeriodRef.current = period;
    if (viewMode !== 'fortnight' || !createdMonths) return;
    const resolved = resolvePanelWindow('fortnight', panelAnchor, createdMonths);
    if (resolved) void navigateToWindow(resolved);
  }, [createdMonths, navigateToWindow, panelAnchor, period, viewMode]);

  const tipOpen = showHoverTip && hoverYmd != null;

  const tipAnchorRef = useMemo(
    () => ({
      get current() {
        return hoverYmd
          ? (gridRef.current?.querySelector<HTMLElement>(
              `[data-pay-cell="${hoverYmd}"]`,
            ) ?? null)
          : null;
      },
    }),
    [hoverYmd],
  );

  const currentWindow = useMemo(
    () =>
      createdMonths
        ? resolveInitialWindow(viewMode, todayYmd, createdMonths)
        : null,
    [createdMonths, todayYmd, viewMode],
  );
  const isOnCurrentWindow =
    currentWindow != null &&
    currentWindow.startYmd === windowBounds.startYmd &&
    currentWindow.endYmd === windowBounds.endYmd;

  const handleGoToCurrentWindow = () => {
    if (currentWindow && !isOnCurrentWindow) {
      void navigateToWindow(currentWindow);
    }
  };

  const navLabel = (bounds: CalendarWindowBounds | null, which: 'prev' | 'next') => {
    if (!bounds) {
      return which === 'prev'
        ? 'Periodo anterior no disponible'
        : 'Periodo siguiente no disponible';
    }
    const title = formatWindowTitle(viewMode, bounds);
    return which === 'prev' ? `Ver anterior: ${title}` : `Ver siguiente: ${title}`;
  };

  return (
    <aside
      className={cn(
        MONTHLY_LIQUID_PANEL_CLASS,
        'space-y-3 p-3 sm:space-y-4 sm:p-4',
        className,
      )}
      aria-label="Calendario de pagos"
      aria-busy={loadingMonth}
    >
      <SectionHeader
        icon={CalendarDays}
        title="Calendario de pagos"
        subtitle={`${periodTitle} · ${pendingInWindow} ${pendingInWindow === 1 ? 'pendiente' : 'pendientes'}`}
        // Mobile: the nav pill takes its own full-width row (44px targets).
        className="max-sm:flex-wrap max-sm:[&>:last-child]:w-full"
        actions={
          <div className={cn(
              'flex items-center gap-0.5 rounded-full p-0.5 max-sm:w-full max-sm:justify-between',
              GLASS_TAB_TRACK_CLASS,
            )}>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="rounded-full max-sm:size-11"
              disabled={!prevWindow || loadingMonth}
              aria-label={navLabel(prevWindow, 'prev')}
              onClick={() => {
                if (prevWindow) void navigateToWindow(prevWindow);
              }}
            >
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-8 rounded-full px-2.5 text-muted-foreground hover:text-foreground max-sm:h-11 max-sm:px-4"
              disabled={loadingMonth || !currentWindow || isOnCurrentWindow}
              aria-label={CURRENT_WINDOW_LABEL_BY_MODE[viewMode]}
              onClick={handleGoToCurrentWindow}
            >
              Hoy
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="rounded-full max-sm:size-11"
              disabled={!nextWindow || loadingMonth}
              aria-label={navLabel(nextWindow, 'next')}
              onClick={() => {
                if (nextWindow) void navigateToWindow(nextWindow);
              }}
            >
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        }
      />

      <SegmentedControl
        value={viewMode}
        onValueChange={handleViewModeChange}
        ariaLabel="Vista del calendario"
        options={[...VIEW_MODE_OPTIONS]}
        className={cn(
          'w-full',
          (!createdMonths || loadingMonth) && 'pointer-events-none opacity-60',
        )}
        listClassName="w-full"
        stretch
        triggerClassName="px-2"
      />

      {failedBounds && !loadingMonth ? (
        <div className="flex items-center justify-between gap-3" role="alert">
          <p className="min-w-0 text-body text-status-overdue">
            No se pudieron cargar los pagos.
          </p>
          <Button
            type="button"
            variant="outline"
            className="h-11 shrink-0 sm:h-9"
            onClick={() => void navigateToWindow(failedBounds)}
          >
            Reintentar
          </Button>
        </div>
      ) : null}

      <div
        ref={gridRef}
        className={cn(
          'relative grid w-full grid-cols-7 gap-0.5',
          loadingMonth && 'pointer-events-none opacity-60',
        )}
        onPointerLeave={() => setHoverYmd(null)}
      >
        {WEEKDAY_LABELS.map((label, col) => {
          const hoverCol =
            hoverYmd != null
              ? (() => {
                  const [y, m, d] = hoverYmd.split('-').map(Number);
                  return (new Date(y, m - 1, d).getDay() + 6) % 7;
                })()
              : null;
          return (
            <span
              key={label}
              className={cn(
                'pb-1 text-center text-caption font-medium uppercase tracking-wide transition-colors duration-200',
                hoverCol === col ? 'text-foreground' : 'text-muted-foreground',
              )}
            >
              {label}
            </span>
          );
        })}

        {cells.map((cell, index) => {
          if (!cell) {
            return (
              <span
                key={`empty-${index}`}
                className="mx-auto block h-10 w-full max-w-10"
              />
            );
          }

          const hot = hoverYmd === cell.ymd;
          const selected = selectedYmd === cell.ymd;
          const isToday = cell.ymd === todayYmd;
          const dim = !!hoverYmd && !hot;
          const lift = !reduce && canHover && hot ? 1.06 : 1;
          const row = Math.floor(index / 7);
          const col = index % 7;
          const selectionVisible = selected && opensDaySheet;
          const hasPending = cell.count > 0;
          const urgency = getDayUrgency(cell.ymd, todayYmd);
          const pendingStyle = hasPending
            ? pendingCellStyle(urgency, hot)
            : null;
          const selectionRing =
            'inset 0 0 0 1.5px color-mix(in srgb, var(--foreground) 22%, transparent)';
          return (
            <span
              key={cell.ymd}
              className="relative mx-auto block h-11 w-full max-w-11 transition-opacity duration-200 sm:h-10 sm:max-w-10"
              style={{ opacity: dim ? 0.35 : 1 }}
            >
              <motion.button
                type="button"
                data-pay-cell={cell.ymd}
                aria-describedby={hot && canHover ? tooltipId : undefined}
                aria-label={`${formatDayHeading(cell.ymd)}${
                  cell.count > 0
                    ? `, ${cell.count} pendiente${cell.count === 1 ? '' : 's'}`
                    : ''
                }`}
                aria-pressed={selectionVisible}
                className="absolute -inset-px block rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring"
                onPointerEnter={() => {
                  if (showHoverTip) setHoverYmd(cell.ymd);
                }}
                onFocus={() => {
                  if (showHoverTip) setHoverYmd(cell.ymd);
                }}
                onBlur={() => setHoverYmd(null)}
                onClick={() => selectDay(cell.ymd)}
                whileTap={
                  reduce ? undefined : { scale: 0.94, transition: SPRING_PRESS }
                }
              >
                <motion.span
                  className={cn(
                    'pointer-events-none absolute inset-px grid place-items-center rounded-lg',
                    'font-sans text-sm font-medium tabular-nums leading-none',
                    selectionVisible && 'font-semibold text-foreground',
                  )}
                  style={{
                    background:
                      pendingStyle?.background ??
                      (selectionVisible
                        ? 'color-mix(in srgb, var(--foreground) 6%, transparent)'
                        : undefined),
                    boxShadow:
                      [
                        pendingStyle?.boxShadow,
                        selectionVisible ? selectionRing : null,
                      ]
                        .filter(Boolean)
                        .join(', ') || 'none',
                    transition: 'background 150ms, box-shadow 150ms',
                  }}
                  initial={reduce ? false : { opacity: 0, scale: 0.72 }}
                  animate={{
                    opacity: 1,
                    scale: lift,
                    transition: reduce
                      ? { duration: 0 }
                      : { ...SPRING_PRESS, delay: (row + col) * 0.012 },
                  }}
                >
                  <AnimatePresence>
                    {hot && showHoverTip ? (
                      <motion.span
                        className="pointer-events-none absolute inset-0 rounded-[inherit] border"
                        style={{
                          borderColor:
                            'color-mix(in srgb, var(--foreground) 40%, transparent)',
                        }}
                        initial={reduce ? false : { opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        transition={{ duration: 0.12, ease: EASE_OUT }}
                      />
                    ) : null}
                  </AnimatePresence>
                  <span
                    className={cn(
                      'relative z-10',
                      hasPending && 'font-semibold text-foreground',
                      isToday &&
                        'grid size-6 place-items-center rounded-full bg-primary font-bold text-white shadow-[0_0_10px_-2px_var(--primary)]',
                    )}
                  >
                    {cell.day}
                  </span>
                  {hasPending ? (
                    <span
                      className="absolute inset-x-0 bottom-1 z-10 flex justify-center gap-0.5"
                      aria-hidden
                    >
                      {Array.from({
                        length: Math.min(cell.count, MAX_PENDING_DOTS),
                      }).map((_, dotIndex) => (
                        <span
                          key={dotIndex}
                          className="block size-[3px] rounded-full"
                          style={{
                            backgroundColor:
                              URGENCY_HEX[urgency] ?? GLASS_DOT_COLOR,
                          }}
                        />
                      ))}
                    </span>
                  ) : null}
                </motion.span>
              </motion.button>
            </span>
          );
        })}

        {showHoverTip ? (
          <Tooltip
            key={hoverYmd ?? 'closed'}
            id={tooltipId}
            open={tipOpen}
            onOpenChange={(open) => {
              if (!open) setHoverYmd(null);
            }}
            anchorRef={tipAnchorRef}
            side="top"
            className="flex max-w-[16rem] flex-col gap-1"
            content={
              hoverYmd ? (
                <>
                  <span className="text-muted-foreground">
                    {formatDayHeading(hoverYmd)}
                  </span>
                  {hoverItems.length === 0 ? (
                    <span className="text-foreground">Sin pagos pendientes</span>
                  ) : (
                    <>
                      <span className="font-sans font-semibold tabular-nums text-foreground">
                        {formatCurrency(hoverTotal)}
                        <span className="ml-1 text-muted-foreground">
                          · {hoverItems.length} pendiente
                          {hoverItems.length === 1 ? '' : 's'}
                        </span>
                      </span>
                      <ul className="flex flex-col gap-0.5 text-caption text-muted-foreground">
                        {hoverItems.slice(0, 3).map((item) => (
                          <li
                            key={`${item.type}-${item.sourceId}-${item.date}`}
                            className="truncate"
                          >
                            {calendarItemName(item.name)}
                          </li>
                        ))}
                        {hoverItems.length > 3 ? (
                          <li>y {hoverItems.length - 3} más…</li>
                        ) : null}
                      </ul>
                    </>
                  )}
                </>
              ) : null
            }
          />
        ) : null}
      </div>

      {opensDaySheet ? (
        <p className="text-center text-caption text-muted-foreground">
          Toca un día con puntos para ver qué falta pagar
        </p>
      ) : null}

      <ul
        className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-caption text-muted-foreground"
        aria-label="Leyenda del calendario"
      >
        {DAY_URGENCY_LEGEND.map(({ urgency, label }) => (
          <li key={urgency} className="flex items-center gap-1.5">
            <span
              className="block size-1.5 rounded-full"
              style={{
                backgroundColor: URGENCY_HEX[urgency] ?? GLASS_DOT_COLOR,
              }}
              aria-hidden
            />
            {label}
          </li>
        ))}
      </ul>

      <ResponsiveOverlay
        open={sheetOpen && opensDaySheet}
        onOpenChange={setSheetOpen}
        title={formatDaySheetTitle(selectedYmd)}
        description="Lo que falta pagar ese día."
        dismissLabel="Cerrar"
      >
        <DaySheetBody ymd={selectedYmd} items={dayItems} todayYmd={todayYmd} />
      </ResponsiveOverlay>
    </aside>
  );
};

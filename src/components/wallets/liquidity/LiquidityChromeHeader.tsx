'use client';

import { useState } from 'react';
import { Check, ChevronDown, ChevronLeft, ChevronRight, Goal } from 'lucide-react';
import { StatusChip } from '@/components/glass/StatusChip';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { formatMonthTitle } from '@/lib/calendar-dates';
import {
  formatMonthYearLabel,
  formatShortMonthLabel,
} from '@/components/wallets/liquidity/liquidity-personalization';
import { cn } from '@/lib/utils';

type LiquidityChromeHeaderProps = {
  /** Every projected month; stepping past the chart window widens it. */
  monthKeys: string[];
  selectedMonthKey: string;
  currentMonthKey: string;
  onSelectMonth: (monthKey: string) => void;
};

const parseMonthKey = (monthKey: string) => {
  const [year, month] = monthKey.split('-').map(Number);
  return { year: year ?? 0, month: month ?? 1 };
};

const formatMonthName = (monthKey: string): string => {
  const { month } = parseMonthKey(monthKey);
  return formatMonthTitle(month);
};

type MonthStepButtonProps = {
  direction: 'prev' | 'next';
  targetMonthKey: string | null;
  onSelectMonth: (monthKey: string) => void;
};

const MonthStepButton = ({ direction, targetMonthKey, onSelectMonth }: MonthStepButtonProps) => {
  const Icon = direction === 'prev' ? ChevronLeft : ChevronRight;
  const verb = direction === 'prev' ? 'Ir al mes anterior' : 'Ir al mes siguiente';
  const targetLabel = targetMonthKey ? formatMonthName(targetMonthKey) : null;
  const label = targetLabel ? `${verb}: ${targetLabel}` : `${verb} (no hay más meses)`;

  const handleClick = () => {
    if (targetMonthKey) onSelectMonth(targetMonthKey);
  };

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="inline-flex shrink-0">
          <Button
            type="button"
            variant="ghost"
            size="icon-lg"
            className="size-11 rounded-full"
            disabled={!targetMonthKey}
            onClick={handleClick}
            aria-label={label}
          >
            <Icon className="size-5 shrink-0" strokeWidth={2.25} aria-hidden />
          </Button>
        </span>
      </TooltipTrigger>
      <TooltipContent side="bottom" sideOffset={4}>
        {targetLabel ? `${verb} (${targetLabel})` : 'No hay más meses proyectados'}
      </TooltipContent>
    </Tooltip>
  );
};

type LiquidityMonthPickerProps = {
  monthKeys: string[];
  selectedMonthKey: string;
  currentMonthKey: string;
  onSelectMonth: (monthKey: string) => void;
};

const LiquidityMonthPicker = ({
  monthKeys,
  selectedMonthKey,
  currentMonthKey,
  onSelectMonth,
}: LiquidityMonthPickerProps) => {
  const [open, setOpen] = useState(false);
  const { year } = parseMonthKey(selectedMonthKey);
  const currentYear = parseMonthKey(currentMonthKey).year;
  const monthName = formatMonthName(selectedMonthKey);
  const isCurrent = selectedMonthKey === currentMonthKey;

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className={cn(
            'flex min-h-11 min-w-0 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-xl px-2',
            'transition-colors hover:bg-foreground/[0.04]',
            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50',
          )}
          aria-label={`Elegir mes en detalle: ${monthName} ${year}`}
          aria-live="polite"
        >
          <span className="truncate text-lg font-semibold leading-tight tracking-tight">
            {monthName}
            {year !== currentYear ? (
              <span className="font-medium text-muted-foreground"> {year}</span>
            ) : null}
          </span>
          {isCurrent ? (
            <StatusChip tone="neutral" className="shrink-0">
              Actual
            </StatusChip>
          ) : null}
          <ChevronDown className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="center" className="w-[19rem] p-2">
        <p className="mb-2 px-1 eyebrow text-muted-foreground">Elige un mes</p>
        <div className="grid grid-cols-3 gap-1" role="group" aria-label="Meses">
          {monthKeys.map((monthKey) => {
            const isSelected = monthKey === selectedMonthKey;
            return (
              <DropdownMenuItem
                key={monthKey}
                role="menuitemradio"
                aria-checked={isSelected}
                aria-label={
                  monthKey === currentMonthKey
                    ? `${formatMonthYearLabel(monthKey)}, mes actual`
                    : formatMonthYearLabel(monthKey)
                }
                className={cn(
                  'justify-center gap-1 px-1.5 text-xs font-medium capitalize',
                  isSelected && 'bg-foreground/[0.08] font-semibold',
                  monthKey === currentMonthKey && 'underline decoration-2 underline-offset-4',
                )}
                onSelect={() => onSelectMonth(monthKey)}
              >
                {isSelected ? <Check className="size-3.5" aria-hidden /> : null}
                {formatShortMonthLabel(monthKey)}
              </DropdownMenuItem>
            );
          })}
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
};

/** One job: pick the month in detail. The chart's range lives in the chart card. */
export const LiquidityChromeHeader = ({
  monthKeys,
  selectedMonthKey,
  currentMonthKey,
  onSelectMonth,
}: LiquidityChromeHeaderProps) => {
  const selectedIndex = monthKeys.indexOf(selectedMonthKey);
  const prevMonthKey = selectedIndex > 0 ? (monthKeys[selectedIndex - 1] ?? null) : null;
  const nextMonthKey =
    selectedIndex >= 0 && selectedIndex < monthKeys.length - 1
      ? (monthKeys[selectedIndex + 1] ?? null)
      : null;

  return (
    <div className="flex min-w-0 items-center gap-1" role="group" aria-label="Mes en detalle">
      <MonthStepButton direction="prev" targetMonthKey={prevMonthKey} onSelectMonth={onSelectMonth} />
      <LiquidityMonthPicker
        monthKeys={monthKeys}
        selectedMonthKey={selectedMonthKey}
        currentMonthKey={currentMonthKey}
        onSelectMonth={onSelectMonth}
      />
      <MonthStepButton direction="next" targetMonthKey={nextMonthKey} onSelectMonth={onSelectMonth} />
    </div>
  );
};

/** Header action of the month card, only when another month is in detail. */
export const JumpToCurrentMonth = ({ onClick }: { onClick: () => void }) => (
  <Tooltip>
    <TooltipTrigger asChild>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="size-11 rounded-full text-muted-foreground hover:text-foreground sm:size-9"
        aria-label="Ir al mes actual"
        onClick={onClick}
      >
        <Goal className="size-5" aria-hidden />
      </Button>
    </TooltipTrigger>
    <TooltipContent side="bottom" sideOffset={4}>
      Ir al mes actual
    </TooltipContent>
  </Tooltip>
);

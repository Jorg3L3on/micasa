'use client';

import { ChevronLeft, ChevronRight, RotateCcw } from 'lucide-react';
import { GlassInset } from '@/components/glass/GlassInset';
import { Button } from '@/components/ui/button';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';

type DetailPeriodNavProps = {
  /** Small line above the period, such as "Mes actual". */
  eyebrow: string;
  label: string;
  previousLabel: string;
  nextLabel: string;
  resetLabel: string;
  canGoNext: boolean;
  showReset: boolean;
  onPrevious: () => void;
  onNext: () => void;
  onReset: () => void;
};

const ARROW_CLASS = 'size-11 shrink-0 rounded-full sm:size-9';
const BOX_CLASS = 'min-h-14 flex-1 px-3 py-2 text-center';

/**
 * Month or statement cycle stepper shared by the wallet and card detail pages.
 * Away from the current period the box itself goes back to it, so nothing
 * changes size between periods.
 */
export const DetailPeriodNav = ({
  eyebrow,
  label,
  previousLabel,
  nextLabel,
  resetLabel,
  canGoNext,
  showReset,
  onPrevious,
  onNext,
  onReset,
}: DetailPeriodNavProps) => {
  const period = (
    <span className="block truncate text-sm font-semibold tabular-nums" title={label}>
      {label}
    </span>
  );

  return (
    <div className="flex items-center gap-2">
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            className={ARROW_CLASS}
            onClick={onPrevious}
            aria-label={previousLabel}
          >
            <ChevronLeft className="h-4 w-4" aria-hidden />
          </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom">{previousLabel}</TooltipContent>
      </Tooltip>
      {showReset ? (
        <GlassInset
          as="button"
          onClick={onReset}
          aria-label={`${label}. ${resetLabel}`}
          className={BOX_CLASS}
        >
          <span className="flex items-center justify-center gap-1 text-caption font-medium text-primary-text">
            <RotateCcw className="size-3 shrink-0" aria-hidden />
            <span className="truncate">{resetLabel}</span>
          </span>
          {period}
        </GlassInset>
      ) : (
        <GlassInset className={BOX_CLASS}>
          <p className="eyebrow text-muted-foreground">{eyebrow}</p>
          {period}
        </GlassInset>
      )}
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            className={ARROW_CLASS}
            onClick={onNext}
            disabled={!canGoNext}
            aria-label={nextLabel}
          >
            <ChevronRight className="h-4 w-4" aria-hidden />
          </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom">{nextLabel}</TooltipContent>
      </Tooltip>
    </div>
  );
};

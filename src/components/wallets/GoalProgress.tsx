import type { ReactNode } from 'react';
import type { GoalView } from '@/components/wallets/goal-view';
import { MONTHLY_ICON_PILL_CLASS } from '@/components/monthly/monthly-panel-shell';
import { STATUS_FILL_CLASS, STATUS_TEXT_CLASS } from '@/lib/status-tone';
import { cn, formatCurrency } from '@/lib/utils';

/** Icon of the goal's state. With the bar, the only color on a goal. */
export const GoalIcon = ({ view }: { view: GoalView }) => (
  <span
    className={cn(
      MONTHLY_ICON_PILL_CLASS,
      view.tone === 'neutral' ? 'text-muted-foreground' : STATUS_TEXT_CLASS[view.tone],
    )}
    aria-hidden
  >
    <view.icon className="size-4" />
  </span>
);

type GoalProgressProps = {
  view: GoalView;
  /** Saved amount, already formatted. */
  saved: ReactNode;
  label: string;
  size?: 'card' | 'hero';
};

/** Saved amount first, then the target and one bar. */
export const GoalProgress = ({ view, saved, label, size = 'card' }: GoalProgressProps) => (
  <div className="space-y-2">
    <div className="flex items-baseline justify-between gap-3 tabular-nums">
      <p className="flex min-w-0 flex-wrap items-baseline gap-x-1.5">
        <span className="sr-only">Ahorrado</span>
        <span
          className={cn(
            'font-semibold tracking-tight text-foreground',
            size === 'hero' ? 'text-3xl' : 'text-lg',
          )}
        >
          {saved}
        </span>
        {view.goalAmount > 0 ? (
          <span className={cn('text-muted-foreground', size === 'hero' ? 'text-sm' : 'text-xs')}>
            de {formatCurrency(view.goalAmount)}
          </span>
        ) : null}
      </p>
      <span className="shrink-0 text-xs font-semibold text-muted-foreground">{view.percent}%</span>
    </div>
    <div
      role="progressbar"
      aria-label={label}
      aria-valuenow={view.percent}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuetext={`${view.percent}% ahorrado. ${view.remainingText}`}
      className="h-2 overflow-hidden rounded-full bg-muted/60"
    >
      <div
        className={cn(
          'h-full rounded-full transition-[width] duration-300 ease-out motion-reduce:transition-none',
          view.tone === 'neutral' ? 'bg-muted-foreground/60' : STATUS_FILL_CLASS[view.tone],
        )}
        style={{ width: `${view.percent}%` }}
      />
    </div>
  </div>
);

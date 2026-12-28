import { STATUS_FILL_CLASS, STATUS_TEXT_CLASS, type StatusTone } from '@/lib/status-tone';
import { cn, formatCurrency } from '@/lib/utils';

/** Yellow from 80% used, red once the amount is passed. Same rule everywhere. */
const usageTone = (spent: number, total: number): StatusTone => {
  if (spent > total) return 'overdue';
  return total > 0 && spent / total >= 0.8 ? 'pending' : 'expense';
};

type Props = {
  spent: number;
  total: number;
  /** What the bar measures, for screen readers. */
  label: string;
  /** `sm` for a category inside a budget. */
  size?: 'default' | 'sm';
  className?: string;
};

/** One bar, what was spent and what is left. */
export const BudgetUsage = ({ spent, total, label, size = 'default', className }: Props) => {
  const tone = usageTone(spent, total);
  const percent = total > 0 ? Math.round((spent / total) * 100) : spent > 0 ? 100 : 0;
  const remaining = total - spent;
  const remainingText =
    remaining < 0
      ? `Excedido ${formatCurrency(-remaining)}`
      : `Quedan ${formatCurrency(remaining)}`;

  return (
    <div className={cn('space-y-1.5', className)}>
      <div
        role="progressbar"
        aria-label={label}
        aria-valuenow={Math.min(percent, 100)}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuetext={remainingText}
        className={cn('overflow-hidden rounded-full bg-muted/60', size === 'sm' ? 'h-1.5' : 'h-2')}
      >
        <div
          className={cn(
            'h-full rounded-full transition-[width] duration-300 ease-out motion-reduce:transition-none',
            STATUS_FILL_CLASS[tone],
          )}
          style={{ width: `${Math.min(Math.max(percent, 0), 100)}%` }}
        />
      </div>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 tabular-nums">
        <span className="text-xs text-muted-foreground">
          {formatCurrency(spent)} de {formatCurrency(total)}
        </span>
        <span
          className={cn(
            'font-semibold',
            size === 'sm' ? 'text-xs' : 'text-sm',
            tone === 'expense' ? 'text-foreground' : STATUS_TEXT_CLASS[tone],
          )}
        >
          {remainingText}
        </span>
      </div>
    </div>
  );
};

import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { StatusChip } from '@/components/glass/StatusChip';
import { MONTHLY_LIQUID_PANEL_CLASS, PANEL_INSET_CLASS } from '@/components/monthly/monthly-panel-shell';
import { CurrencyTicker } from '@/components/motion/number-ticker';
import { STATUS_SOFT_CLASS, type StatusTone } from '@/lib/status-tone';
import { AURA_TONE_HEX, getAuraBloomImage, type AuraTone } from '@/lib/ui/aura-palette';
import { cn, formatCurrency } from '@/lib/utils';

const TONE_AURA: Record<StatusTone, AuraTone> = {
  success: 'emerald',
  pending: 'amber',
  overdue: 'destructive',
  income: 'primary',
  expense: 'violet',
  info: 'blue',
};

/**
 * Panel's 24px hero size, stepped down only when the figure would not fit the
 * tile's own width (a tabular character is at most about 0.62em wide).
 */
const amountFontSize = (text: string) =>
  `min(1.5rem, calc(100cqw / ${(Math.max(text.length, 1) * 0.62).toFixed(2)}))`;

export type KpiTileProps = {
  label: string;
  /** A number is money. A string is shown as written ("1 de 29", a date). */
  amount: number | string;
  subtitle?: ReactNode;
  icon?: LucideIcon;
  /** Colors the icon and the bloom; `overdue` also colors the amount. */
  tone?: StatusTone;
  /** Short status word. Hidden below `sm`: say it in the subtitle too when it matters. */
  badge?: string;
  /** The tile sits inside a `GlassCard`: faint inset instead of its own glass. */
  inCard?: boolean;
  className?: string;
  /** Under the subtitle: a split bar, a short legend. */
  children?: ReactNode;
};

/** Panel's hero metric. Grid: `grid grid-cols-1 gap-3 min-[360px]:grid-cols-2 sm:gap-4`, four at most. */
export const KpiTile = ({
  label,
  amount,
  subtitle,
  icon: Icon,
  tone,
  badge,
  inCard = false,
  className,
  children,
}: KpiTileProps) => {
  const amountClass = cn(
    'font-semibold tabular-nums',
    tone === 'overdue' ? 'text-status-overdue' : 'text-foreground',
  );

  return (
    <div
      role="group"
      aria-label={label}
      className={cn(
        inCard ? cn(PANEL_INSET_CLASS, 'p-3') : cn(MONTHLY_LIQUID_PANEL_CLASS, 'p-3 sm:p-4'),
        'min-w-0',
        className,
      )}
      style={
        inCard
          ? undefined
          : { backgroundImage: getAuraBloomImage(AURA_TONE_HEX[tone ? TONE_AURA[tone] : 'primary']) }
      }
    >
      <div className="mb-1.5 flex items-center justify-between gap-1.5">
        <span className="flex min-w-0 items-center gap-1.5">
          {Icon ? (
            <span
              className={cn(
                'flex size-5 shrink-0 items-center justify-center rounded-md',
                tone ? STATUS_SOFT_CLASS[tone] : 'bg-primary/15 text-foreground',
              )}
            >
              <Icon className="size-3" aria-hidden />
            </span>
          ) : null}
          <span className="eyebrow line-clamp-2 min-w-0 break-words leading-tight text-muted-foreground" title={label}>
            {label}
          </span>
        </span>
        {badge ? (
          <StatusChip tone={tone ?? 'neutral'} className="hidden shrink-0 sm:inline-flex">
            {badge}
          </StatusChip>
        ) : null}
      </div>
      <div className="@container min-w-0">
        {typeof amount === 'number' ? (
          <p className="whitespace-nowrap" style={{ fontSize: amountFontSize(formatCurrency(amount)) }}>
            <CurrencyTicker value={amount} className={amountClass} />
          </p>
        ) : (
          <p
            className={cn('truncate', amountClass)}
            style={{ fontSize: `max(1rem, ${amountFontSize(amount)})` }}
            title={amount}
          >
            {amount}
          </p>
        )}
      </div>
      {subtitle ? (
        <p className="mt-0.5 break-words text-caption leading-snug text-muted-foreground">{subtitle}</p>
      ) : null}
      {children}
    </div>
  );
};

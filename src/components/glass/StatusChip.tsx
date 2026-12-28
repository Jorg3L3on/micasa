import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { STATUS_SOFT_CLASS, type StatusTone } from '@/lib/status-tone';
import { cn } from '@/lib/utils';

export type ChipTone = StatusTone | 'neutral';

export type StatusChipProps = {
  /** `neutral` is for facts that are not a status ("Actual", "Estimado"). */
  tone: ChipTone;
  icon?: LucideIcon;
  className?: string;
  children: ReactNode;
};

/** Panel's soft status chip. One or two words in sentence case ("Vencido", "En rojo"). */
export const StatusChip = ({ tone, icon: Icon, className, children }: StatusChipProps) => (
  <Badge
    variant="outline"
    title={typeof children === 'string' ? children : undefined}
    className={cn(
      'h-5 min-w-0 max-w-full shrink rounded-full border-transparent px-2 text-caption font-semibold',
      tone === 'neutral' ? 'bg-muted text-muted-foreground' : STATUS_SOFT_CLASS[tone],
      className,
    )}
  >
    {Icon ? <Icon className="shrink-0" aria-hidden /> : null}
    <span className="truncate">{children}</span>
  </Badge>
);

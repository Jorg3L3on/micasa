import type { ReactNode } from 'react';
import Link from 'next/link';
import { AlertCircle, Inbox, SearchX, type LucideIcon } from 'lucide-react';
import { GlassCard } from '@/components/glass/GlassCard';
import { MONTHLY_ICON_PILL_CLASS } from '@/components/monthly/monthly-panel-shell';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export type PageStateKind = 'empty' | 'error' | 'not-found';

const KIND_ICON: Record<PageStateKind, LucideIcon> = {
  empty: Inbox,
  error: AlertCircle,
  'not-found': SearchX,
};

export type PageStateProps = {
  kind: PageStateKind;
  title: string;
  description?: ReactNode;
  /** Replaces the icon of the kind. */
  icon?: LucideIcon;
  /** Primary button, or the second one when there is `onRetry`. */
  action?: { label: string } & ({ href: string; onClick?: never } | { onClick: () => void; href?: never });
  /** Shows "Reintentar" as the primary button. */
  onRetry?: () => void;
  /** The state sits inside a `GlassCard`: no surface of its own. */
  inCard?: boolean;
  className?: string;
};

const BUTTON_CLASS = 'h-11 max-w-full px-5';

/** Nothing to show, could not load, or does not exist. Our own words, never the server's message. */
export const PageState = ({
  kind,
  title,
  description,
  icon,
  action,
  onRetry,
  inCard = false,
  className,
}: PageStateProps) => {
  const Icon = icon ?? KIND_ICON[kind];
  const Heading = inCard ? 'h3' : 'h2';
  const actionVariant = onRetry ? 'outline' : 'default';

  const body = (
    <div
      role={kind === 'error' ? 'alert' : undefined}
      className={cn(
        'flex min-w-0 flex-col items-center justify-center gap-3 text-center',
        inCard ? cn('px-2 py-8', className) : 'px-2 py-10 sm:py-12',
      )}
    >
      <span
        className={cn(MONTHLY_ICON_PILL_CLASS, 'size-12', kind === 'error' && 'text-status-overdue')}
        aria-hidden
      >
        <Icon className="size-6" />
      </span>
      <div className="min-w-0 max-w-sm space-y-1">
        <Heading className="break-words text-section text-foreground">{title}</Heading>
        {description ? <p className="break-words text-body text-muted-foreground">{description}</p> : null}
      </div>
      {onRetry || action ? (
        <div className="mt-1 flex max-w-full flex-wrap items-center justify-center gap-2">
          {onRetry ? (
            <Button type="button" className={BUTTON_CLASS} onClick={onRetry}>
              Reintentar
            </Button>
          ) : null}
          {action?.href != null ? (
            <Button variant={actionVariant} className={BUTTON_CLASS} asChild>
              <Link href={action.href}>{action.label}</Link>
            </Button>
          ) : action ? (
            <Button type="button" variant={actionVariant} className={BUTTON_CLASS} onClick={action.onClick}>
              {action.label}
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );

  if (inCard) return body;

  return (
    <GlassCard as="div" className={cn('mx-auto w-full max-w-lg', className)}>
      {body}
    </GlassCard>
  );
};

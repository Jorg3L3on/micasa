import { useId, type ComponentPropsWithoutRef, type ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { MONTHLY_LIQUID_PANEL_CLASS } from '@/components/monthly/monthly-panel-shell';
import { SectionHeader } from '@/components/section-header';
import { cn } from '@/lib/utils';

type GlassCardHeader =
  | {
      title: ReactNode;
      subtitle?: ReactNode;
      icon?: LucideIcon;
      /** Right side of the header: a chip, toggle, menu or button. */
      actions?: ReactNode;
    }
  | { title?: undefined; subtitle?: never; icon?: never; actions?: never };

export type GlassCardProps = GlassCardHeader & {
  as?: 'section' | 'article' | 'aside' | 'div' | 'form';
  /** Rows reach the card's edges: only the header keeps its padding. */
  flush?: boolean;
} & Omit<ComponentPropsWithoutRef<'section'>, 'title'>;

/**
 * The one card of the app: Panel's liquid glass. A title always renders
 * `SectionHeader`. Never put a GlassCard inside another; use `GlassInset`.
 */
export const GlassCard = ({
  title,
  subtitle,
  icon,
  actions,
  as = 'section',
  flush = false,
  className,
  children,
  ...rest
}: GlassCardProps) => {
  const titleId = useId();
  // The tags accepted by `as` share these attributes; one tag type is enough for TypeScript.
  const Tag = as as 'section';
  const hasHeader = title != null;

  return (
    <Tag
      aria-labelledby={hasHeader && !rest['aria-label'] ? titleId : undefined}
      {...rest}
      className={cn(
        MONTHLY_LIQUID_PANEL_CLASS,
        'min-w-0',
        flush ? 'overflow-hidden' : 'p-3 sm:p-4',
        className,
      )}
    >
      {hasHeader ? (
        <SectionHeader
          id={titleId}
          icon={icon}
          title={
            typeof title === 'string' ? (
              <span className="line-clamp-2 break-words" title={title}>
                {title}
              </span>
            ) : (
              title
            )
          }
          subtitle={subtitle}
          actions={actions}
          className={flush ? 'p-3 sm:p-4' : children != null ? 'mb-3' : undefined}
        />
      ) : null}
      {children}
    </Tag>
  );
};

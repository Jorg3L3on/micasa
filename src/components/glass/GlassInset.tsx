import type { ComponentPropsWithoutRef, ElementType, ReactNode } from 'react';
import { PANEL_INSET_CLASS } from '@/components/monthly/monthly-panel-shell';
import { cn } from '@/lib/utils';

const INTERACTIVE_CLASS =
  'block min-h-11 w-full text-left text-foreground transition-colors hover:bg-black/[0.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50 dark:hover:bg-white/[0.08]';

export type GlassInsetProps<T extends ElementType = 'div'> = {
  /** `'button'`, `'a'` or `Link` turn the inset into a 44px target with hover and focus. */
  as?: T;
  className?: string;
  children?: ReactNode;
} & Omit<ComponentPropsWithoutRef<T>, 'as' | 'className' | 'children'>;

/** Tile or row inside a `GlassCard`. For a list, pass `className="divide-y divide-border/40 p-0"`. */
export const GlassInset = <T extends ElementType = 'div'>({
  as,
  className,
  children,
  ...rest
}: GlassInsetProps<T>) => {
  const Tag: ElementType = as ?? 'div';
  const interactive = as === 'button' || 'href' in rest;

  return (
    <Tag
      {...(as === 'button' ? { type: 'button' } : null)}
      {...rest}
      className={cn(PANEL_INSET_CLASS, 'min-w-0 p-3', interactive && INTERACTIVE_CLASS, className)}
    >
      {children}
    </Tag>
  );
};

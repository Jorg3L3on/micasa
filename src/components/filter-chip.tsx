import Link from 'next/link';
import type { ReactNode } from 'react';
import {
  AURA_TAB_INDICATOR_CLASS,
  PANEL_INSET_CLASS,
} from '@/components/monthly/monthly-panel-shell';
import { cn } from '@/lib/utils';

type FilterChipProps = {
  selected: boolean;
  children: ReactNode;
  count?: number;
  onClick?: () => void;
  href?: string;
  className?: string;
  ariaLabel?: string;
};

const chipClass = (selected: boolean, className?: string) =>
  cn(
    PANEL_INSET_CLASS,
    'relative inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full px-3 text-sm font-medium transition-colors sm:min-h-9',
    // Outline, not ring: the pill's own shadow would replace a ring.
    'outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring',
    selected
      ? cn(AURA_TAB_INDICATOR_CLASS, 'border-transparent text-foreground dark:border-transparent')
      : 'text-muted-foreground hover:text-foreground',
    className,
  );

const ChipBody = ({ children, count }: { children: ReactNode; count?: number }) => (
  <>
    {children}
    {count != null ? (
      <span className="tabular-nums opacity-80">({count})</span>
    ) : null}
  </>
);

/** Filter or settings chip: glass pill with the aura when chosen, faint inset when not. */
export const FilterChip = ({
  selected,
  children,
  count,
  onClick,
  href,
  className,
  ariaLabel,
}: FilterChipProps) => {
  if (href) {
    return (
      <Link
        href={href}
        aria-current={selected ? 'page' : undefined}
        aria-label={ariaLabel}
        className={chipClass(selected, className)}
      >
        <ChipBody count={count}>{children}</ChipBody>
      </Link>
    );
  }

  return (
    <button
      type="button"
      aria-pressed={selected}
      aria-label={ariaLabel}
      onClick={onClick}
      className={chipClass(selected, className)}
    >
      <ChipBody count={count}>{children}</ChipBody>
    </button>
  );
};

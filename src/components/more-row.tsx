import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';

/** Row of the Más sheet: the whole 48px line is the button or link. */
export const MORE_ROW_CLASS =
  'flex min-h-12 w-full items-center gap-3 px-3 text-left text-sm font-medium transition-colors outline-none hover:bg-foreground/[0.04] focus-visible:bg-foreground/[0.06] active:bg-foreground/[0.06]';

export const MoreRowBody = ({
  icon: Icon,
  label,
  trailing,
}: {
  icon: LucideIcon;
  label: string;
  trailing?: ReactNode;
}) => (
  <>
    <Icon className="size-5 shrink-0 text-muted-foreground" strokeWidth={1.75} aria-hidden />
    <span className="min-w-0 flex-1 truncate">{label}</span>
    {trailing}
  </>
);

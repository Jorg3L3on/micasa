'use client';

import { Children, useState, type ReactNode } from 'react';
import {
  CalendarRange,
  HandCoins,
  History,
  Home,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import { GlassCard } from '@/components/glass/GlassCard';
import { Button } from '@/components/ui/button';

const VISIBLE_ROWS = 5;

const ICONS = {
  houses: Home,
  wallets: Wallet,
  fortnights: CalendarRange,
  loans: HandCoins,
  activity: History,
} satisfies Record<string, LucideIcon>;

type AdminIconName = keyof typeof ICONS;

type AdminListCardProps = {
  title: string;
  subtitle?: string;
  /** A name, because a server page cannot pass the component itself. */
  icon: AdminIconName;
  emptyText: string;
  children: ReactNode;
};

/** One list of the user page: five rows, then "Ver N más". */
export function AdminListCard({
  title,
  subtitle,
  icon,
  emptyText,
  children,
}: AdminListCardProps) {
  const [expanded, setExpanded] = useState(false);
  const rows = Children.toArray(children);
  const hidden = rows.length - VISIBLE_ROWS;

  return (
    <GlassCard
      flush
      icon={ICONS[icon]}
      title={title}
      subtitle={subtitle ?? (rows.length > 0 ? String(rows.length) : undefined)}
    >
      {rows.length === 0 ? (
        <p className="px-3 pb-4 text-sm text-muted-foreground sm:px-4">{emptyText}</p>
      ) : (
        <ul className="divide-y divide-border/60 border-t border-border/60">
          {expanded ? rows : rows.slice(0, VISIBLE_ROWS)}
        </ul>
      )}
      {hidden > 0 ? (
        <div className="border-t border-border/60 p-1.5">
          <Button
            type="button"
            variant="ghost"
            className="h-11 w-full"
            aria-expanded={expanded}
            onClick={() => setExpanded((value) => !value)}
          >
            {expanded ? 'Ver menos' : `Ver ${hidden} más`}
          </Button>
        </div>
      ) : null}
    </GlassCard>
  );
}

/** Name and detail on the left, amount or chip on the right. */
export function AdminListRow({
  title,
  detail,
  trailing,
}: {
  title: string;
  detail?: ReactNode;
  trailing?: ReactNode;
}) {
  return (
    <li className="flex min-h-14 items-center justify-between gap-3 px-3 py-2.5 text-sm sm:px-4">
      <div className="min-w-0">
        <p className="truncate font-medium text-foreground" title={title}>
          {title}
        </p>
        {detail ? (
          <div className="truncate text-caption text-muted-foreground">{detail}</div>
        ) : null}
      </div>
      {trailing ? <div className="shrink-0 text-right">{trailing}</div> : null}
    </li>
  );
}

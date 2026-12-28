'use client';

import { useState } from 'react';
import { CheckCircle2, MoreVertical, Undo2 } from 'lucide-react';
import { GlassCard } from '@/components/glass/GlassCard';
import { Money } from '@/components/money';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { formatDate } from '@/lib/utils';
import type { SettledInstallmentItem } from '@/types/catalog';

/** Rows listed before "Ver N más". */
const VISIBLE_ROWS = 4;

/** Purchases and plans marked as paid off, to undo it at any time. */
export const CreditCardSettledSection = ({
  items,
  onUndo,
}: {
  items: SettledInstallmentItem[];
  onUndo: (item: SettledInstallmentItem) => void;
}) => {
  const [showAll, setShowAll] = useState(false);
  if (items.length === 0) return null;
  const listed = showAll ? items : items.slice(0, VISIBLE_ROWS);

  return (
    <GlassCard
      icon={CheckCircle2}
      title="Ya terminaste de pagar"
      subtitle="Sus cuotas ya no se piden"
    >
      <ul className="divide-y divide-border/40">
        {listed.map((item) => (
          <li key={`${item.kind}-${item.id}`} className="flex items-center">
            <div className="flex min-h-11 min-w-0 flex-1 items-center gap-3 py-2 pr-2">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium" title={item.name}>
                  {item.name}
                </span>
                <span className="block text-xs text-muted-foreground">
                  {item.kind === 'plan' ? 'Plan' : 'Compra'} · {formatDate(item.settledOn)}
                </span>
              </span>
              <span className="flex items-baseline gap-1.5">
                <Money value={item.monthlyAmount} tone="neutral" />
                <span className="text-xs text-muted-foreground">al mes</span>
              </span>
            </div>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-11 shrink-0"
                  aria-label={`Opciones para ${item.name}`}
                >
                  <MoreVertical className="size-4" aria-hidden />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onClick={() => onUndo(item)}>
                  <Undo2 aria-hidden />
                  {item.kind === 'plan' ? 'Todavía lo estoy pagando' : 'Todavía la estoy pagando'}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </li>
        ))}
      </ul>
      {items.length > VISIBLE_ROWS ? (
        <Button
          type="button"
          variant="outline"
          className="mt-3 h-11 w-full rounded-xl"
          aria-expanded={showAll}
          onClick={() => setShowAll((value) => !value)}
        >
          {showAll ? 'Ver menos' : `Ver ${items.length - VISIBLE_ROWS} más`}
        </Button>
      ) : null}
    </GlassCard>
  );
};

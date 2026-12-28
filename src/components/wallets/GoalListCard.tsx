'use client';

import Link from 'next/link';
import {
  Archive,
  ArrowLeftRight,
  MoreHorizontal,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { GlassCard } from '@/components/glass/GlassCard';
import { StatusChip } from '@/components/glass/StatusChip';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { SwipeDeleteRow } from '@/components/ui/swipe-delete-row';
import { GoalIcon, GoalProgress } from '@/components/wallets/GoalProgress';
import { goalView } from '@/components/wallets/goal-view';
import type { GoalActions } from '@/components/wallets/use-goal-actions';
import { useIsMobile } from '@/hooks/use-mobile';
import { formatCurrency } from '@/lib/utils';
import type { WalletListItem } from '@/types/catalog';

type GoalListCardProps = {
  goal: WalletListItem;
  href: string;
  actions: GoalActions;
};

/** Above the link that covers the card. */
const ABOVE_LINK_CLASS = 'relative z-10';

export const GoalListCard = ({ goal, href, actions }: GoalListCardProps) => {
  const isMobile = useIsMobile();
  const view = goalView(goal);
  const isArchived = view.state === 'archived';

  const primary = isArchived
    ? { label: 'Restaurar', icon: RotateCcw, onClick: () => actions.restore(goal) }
    : view.canSave
      ? { label: 'Ahorrar', icon: Plus, onClick: () => actions.save(goal) }
      : view.canTransfer
        ? { label: 'Transferir', icon: ArrowLeftRight, onClick: () => actions.transfer(goal) }
        : null;

  return (
    <SwipeDeleteRow
      enabled={isMobile}
      onRequestDelete={() => actions.remove(goal)}
      deleteAriaLabel={`Eliminar ${goal.name}`}
      className="h-full rounded-xl"
      contentClassName="h-full"
    >
      <GlassCard
        as="article"
        aria-label={goal.name}
        className="relative flex h-full flex-col gap-3 transition-colors has-[a:focus-visible]:ring-2 has-[a:focus-visible]:ring-ring/50"
      >
        {/* Metrics of `SectionHeader`, whose icon pill cannot carry the state color. */}
        <div className="flex items-start gap-2.5">
          <GoalIcon view={view} />
          <div className="min-w-0 flex-1 pt-0.5">
            <h3 className="text-section text-foreground">
              <Link
                href={href}
                draggable={false}
                title={goal.name}
                className="line-clamp-2 break-words outline-none after:absolute after:inset-0 after:rounded-xl"
              >
                {goal.name}
              </Link>
            </h3>
            <p className="mt-1.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-caption leading-snug text-muted-foreground">
              {view.dueText}
              {view.chip ? <StatusChip tone="neutral">{view.chip}</StatusChip> : null}
            </p>
          </div>
          <div className={`${ABOVE_LINK_CLASS} -mr-2 -mt-2 flex shrink-0 items-center`}>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="hidden size-9 text-muted-foreground hover:text-destructive md:inline-flex"
              onClick={() => actions.remove(goal)}
              aria-label={`Eliminar ${goal.name}`}
            >
              <Trash2 className="size-4" aria-hidden />
            </Button>
            {isArchived ? null : (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-11 rounded-full md:size-9"
                    aria-label={`Acciones de ${goal.name}`}
                  >
                    <MoreHorizontal className="size-4" aria-hidden />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {view.canSave && view.canTransfer ? (
                    <DropdownMenuItem onSelect={() => actions.transfer(goal)}>
                      <ArrowLeftRight aria-hidden />
                      Transferir
                    </DropdownMenuItem>
                  ) : null}
                  <DropdownMenuItem onSelect={() => actions.edit(goal)}>
                    <Pencil aria-hidden />
                    Editar
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => actions.archive(goal)}>
                    <Archive aria-hidden />
                    Archivar
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        </div>

        <GoalProgress
          view={view}
          saved={formatCurrency(goal.amount)}
          label={`Avance de ${goal.name}`}
        />

        <div className="mt-auto flex min-h-11 items-center justify-between gap-3 border-t border-border/40 pt-2 md:min-h-9">
          <p className="min-w-0 text-sm font-medium tabular-nums">{view.remainingText}</p>
          {primary ? (
            <Button
              type="button"
              variant="outline"
              className={`${ABOVE_LINK_CLASS} h-11 shrink-0 rounded-xl md:h-9`}
              onClick={primary.onClick}
              aria-label={`${primary.label}: ${goal.name}`}
            >
              <primary.icon className="size-4" aria-hidden data-icon="inline-start" />
              {primary.label}
            </Button>
          ) : null}
        </div>
      </GlassCard>
    </SwipeDeleteRow>
  );
};

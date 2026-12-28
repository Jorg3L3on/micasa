'use client';

import { ChevronDown, Power, Tag, Trash2 } from 'lucide-react';
import { CategoryIcon } from '@/components/categories/CategoryIcon';
import { StatusChip } from '@/components/glass/StatusChip';
import { Button } from '@/components/ui/button';
import { SwipeDeleteRow } from '@/components/ui/swipe-delete-row';
import { cn } from '@/lib/utils';
import type { CategoryOption } from '@/types/catalog';

type CategoryTreeRowProps = {
  category: CategoryOption;
  isChild?: boolean;
  /** Second line of a parent, e.g. "3 subcategorías". */
  childrenLabel?: string;
  /** Set only on parents with children. */
  expanded?: boolean;
  onToggleExpanded?: () => void;
  swipeEnabled: boolean;
  isSwipeOpen: boolean;
  onSwipeOpenChange: (open: boolean) => void;
  onEdit: () => void;
  onToggleActive: () => void;
  onRequestDelete: () => void;
};

/**
 * One category. The row opens the edit sheet, which also turns it on or off;
 * from `md` the same actions sit at the end of the row.
 */
export const CategoryTreeRow = ({
  category,
  isChild = false,
  childrenLabel,
  expanded,
  onToggleExpanded,
  swipeEnabled,
  isSwipeOpen,
  onSwipeOpenChange,
  onEdit,
  onToggleActive,
  onRequestDelete,
}: CategoryTreeRowProps) => {
  const active = category.active ?? true;
  const toggleLabel = `${active ? 'Desactivar' : 'Activar'} ${category.name}`;
  const detail = [childrenLabel, category.description].filter(Boolean).join(' · ');

  return (
    <SwipeDeleteRow
      enabled={swipeEnabled}
      isOpen={isSwipeOpen}
      onOpenChange={onSwipeOpenChange}
      onRequestDelete={onRequestDelete}
      deleteAriaLabel={`Eliminar ${category.name}`}
    >
      <div
        className={cn(
          'flex min-w-0 items-center gap-1 pr-1.5 transition-colors hover:bg-muted/40 sm:pr-2.5',
          !active && 'text-muted-foreground',
        )}
      >
        <button
          type="button"
          onClick={onEdit}
          aria-label={`Editar ${category.name}`}
          className={cn(
            'flex min-w-0 flex-1 items-center gap-3 py-2 pl-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/50 sm:pl-4',
            isChild ? 'min-h-12 pl-10 sm:pl-12' : 'min-h-14',
          )}
        >
          <span
            aria-hidden
            className={cn(
              'flex shrink-0 items-center justify-center rounded-xl bg-muted text-muted-foreground',
              isChild ? 'size-8' : 'size-9',
            )}
          >
            {category.icon ? (
              <CategoryIcon icon={category.icon} iconClassName="size-4" />
            ) : (
              <Tag className="size-4" />
            )}
          </span>
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate text-sm font-medium" title={category.name}>
              {category.name}
            </span>
            {detail ? (
              <span className="truncate text-xs text-muted-foreground">{detail}</span>
            ) : null}
          </span>
          {!active ? <StatusChip tone="neutral">Inactiva</StatusChip> : null}
        </button>

        <Button
          variant="ghost"
          size="icon"
          className="hidden size-9 shrink-0 md:inline-flex"
          onClick={onToggleActive}
          aria-label={toggleLabel}
          title={active ? 'Desactivar' : 'Activar'}
        >
          <Power
            className={cn('size-4', active ? 'text-muted-foreground' : 'text-status-income')}
          />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="hidden size-9 shrink-0 text-muted-foreground hover:text-destructive md:inline-flex"
          onClick={onRequestDelete}
          aria-label={`Eliminar ${category.name}`}
          title="Eliminar"
        >
          <Trash2 className="size-4" />
        </Button>

        {onToggleExpanded ? (
          <Button
            variant="ghost"
            size="icon"
            className="size-11 shrink-0 md:size-9"
            onClick={onToggleExpanded}
            aria-expanded={expanded}
            aria-label={`${expanded ? 'Ocultar' : 'Ver'} subcategorías de ${category.name}`}
          >
            <ChevronDown
              className={cn(
                'size-4 text-muted-foreground transition-transform motion-reduce:transition-none',
                expanded && 'rotate-180',
              )}
            />
          </Button>
        ) : (
          // Keeps the desktop actions of every row in the same column.
          <span aria-hidden className="hidden size-9 shrink-0 md:block" />
        )}
      </div>
    </SwipeDeleteRow>
  );
};

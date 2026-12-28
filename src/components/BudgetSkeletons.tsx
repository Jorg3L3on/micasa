import { MONTHLY_LIQUID_PANEL_CLASS } from '@/components/monthly/monthly-panel-shell';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';

export const BudgetRowsSkeleton = () => (
  <div className="divide-y divide-border/40" aria-busy="true" aria-label="Cargando presupuestos">
    {Array.from({ length: 4 }).map((_, index) => (
      <div key={index} className="space-y-3 px-3 py-4 sm:px-4">
        <Skeleton className="h-3.5 w-36 rounded-full" />
        <Skeleton className="h-2.5 w-48 rounded-full" />
        <Skeleton className="h-2 w-full rounded-full" />
      </div>
    ))}
  </div>
);

/** Presupuestos before its code arrives: tabs, then the card with its status control. */
export const BudgetsPageSkeleton = () => (
  <div className="space-y-5">
    <Skeleton className="h-13 w-full rounded-full md:h-11" />
    <div className={cn(MONTHLY_LIQUID_PANEL_CLASS, 'overflow-hidden')}>
      <div className="border-b border-border/40 p-3 sm:p-4">
        <Skeleton className="h-15 w-full rounded-xl md:h-12" />
      </div>
      <BudgetRowsSkeleton />
    </div>
  </div>
);

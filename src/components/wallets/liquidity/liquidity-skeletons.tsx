import { PanelCardSkeleton } from '@/components/loading/page-skeletons';
import { MONTHLY_PANEL_MAIN_COLUMN_CLASS } from '@/components/monthly/MonthlyPanelLayout';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';

/** Proyección: month card, chart card and payments card. */
export const LiquidityProjectionSkeleton = () => (
  <div className={cn(MONTHLY_PANEL_MAIN_COLUMN_CLASS, 'space-y-5')} aria-busy="true" aria-label="Cargando proyección">
    <PanelCardSkeleton bodyClassName="h-44" />
    <PanelCardSkeleton bodyClassName="h-80" />
    <PanelCardSkeleton bodyClassName="h-56" />
  </div>
);

/** The whole page, before the tabs can be used. */
export const LiquidityPageSkeleton = () => (
  <div className="space-y-5">
    <Skeleton className="h-13 w-full rounded-full sm:h-11" />
    <LiquidityProjectionSkeleton />
  </div>
);

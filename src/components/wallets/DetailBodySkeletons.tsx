import { Skeleton } from '@/components/ui/skeleton';
import { PanelCardSkeleton } from '@/components/loading/page-skeletons';
import { MONTHLY_LIQUID_PANEL_CLASS } from '@/components/monthly/monthly-panel-shell';
import { cn } from '@/lib/utils';

const SHELL_CLASS = cn(MONTHLY_LIQUID_PANEL_CLASS, 'p-3 sm:p-4');

/** Silhouette of the wallet detail below the face, so the page does not jump on load. */
export const WalletDetailBodySkeleton = () => (
  <div className="space-y-5" role="status" aria-label="Cargando movimientos">
    <div className={cn(SHELL_CLASS, 'space-y-3 sm:space-y-4')}>
      <Skeleton className="h-14 w-full rounded-xl" />
      <div className="grid grid-cols-1 gap-2 min-[360px]:grid-cols-2 lg:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} className="h-24 rounded-xl" />
        ))}
      </div>
    </div>
    <Skeleton className="h-13 w-full rounded-full" />
    <PanelCardSkeleton bodyClassName="h-64" />
  </div>
);

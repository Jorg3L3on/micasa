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

/** Strips above the card tabs, while the statement loads. */
export const CreditCardCycleSkeleton = () => (
  <div className="space-y-4" role="status" aria-label="Cargando ciclo">
    <Skeleton className="h-20 w-full rounded-2xl" />
    <Skeleton className="h-24 w-full rounded-2xl" />
    <Skeleton className="h-14 w-full rounded-2xl" />
  </div>
);

/** Silhouette of the card detail below the face. */
export const CreditCardDetailBodySkeleton = () => (
  <div className="space-y-4">
    <CreditCardCycleSkeleton />
    <Skeleton className="h-12 w-full rounded-full" />
    <div className={SHELL_CLASS}>
      <Skeleton className="h-64 w-full rounded-xl" />
    </div>
  </div>
);

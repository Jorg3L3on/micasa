import { PanelCardSkeleton } from '@/components/loading/page-skeletons';
import { Skeleton } from '@/components/ui/skeleton';

/** Due payment, cycle purchases and cycle stepper, while the statement loads. */
export const CreditCardCycleSkeleton = () => (
  <div className="space-y-5" role="status" aria-label="Cargando ciclo">
    <PanelCardSkeleton bodyClassName="h-12" />
    <PanelCardSkeleton bodyClassName="h-20" />
    <div className="flex items-center gap-2">
      <Skeleton className="size-11 shrink-0 rounded-full" />
      <Skeleton className="h-14 min-w-0 flex-1 rounded-xl" />
      <Skeleton className="size-11 shrink-0 rounded-full" />
    </div>
  </div>
);

/** Cards under the tabs. */
export const CreditCardTabSkeleton = () => (
  <div className="space-y-5" role="status" aria-label="Cargando movimientos">
    <PanelCardSkeleton bodyClassName="h-64" />
    <PanelCardSkeleton bodyClassName="h-24" />
  </div>
);

/** Silhouette of the card detail below the face. */
export const CreditCardDetailBodySkeleton = () => (
  <div className="space-y-5">
    <CreditCardCycleSkeleton />
    <Skeleton className="h-13 w-full rounded-full" />
    <CreditCardTabSkeleton />
  </div>
);

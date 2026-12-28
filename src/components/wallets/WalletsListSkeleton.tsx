import { Skeleton } from '@/components/ui/skeleton';
import { PanelCardSkeleton } from '@/components/loading/page-skeletons';

const FACE_CLASS = 'aspect-[1.586] w-full rounded-face';

/** Below `md`: the cover flow, its three quick actions and Últimos movimientos. */
const FlowSkeleton = () => (
  <div className="space-y-5 [container-type:inline-size] md:hidden">
    <div className="relative h-[calc(var(--flow-w)/1.586+2.5rem)] overflow-hidden [--flow-w:clamp(300px,90cqw,600px)]">
      <div className="absolute left-1/2 top-2 w-[var(--flow-w)] -translate-x-1/2">
        <Skeleton className={FACE_CLASS} />
      </div>
    </div>
    <div className="mx-auto grid w-full max-w-md grid-cols-3 gap-2">
      {Array.from({ length: 3 }).map((_, index) => (
        <Skeleton key={index} className="h-16 rounded-2xl" />
      ))}
    </div>
    <PanelCardSkeleton bodyClassName="h-44" />
  </div>
);

/** From `md`: the same grid as `WalletsGallery`. */
const GallerySkeleton = () => (
  <div className="hidden grid-cols-2 gap-6 p-1.5 md:grid lg:grid-cols-3 xl:grid-cols-4">
    {Array.from({ length: 8 }).map((_, index) => (
      <Skeleton key={index} className={FACE_CLASS} />
    ))}
  </div>
);

export function WalletsListSkeleton() {
  return (
    <div className="w-full min-w-0" aria-busy="true" aria-label="Cargando billeteras">
      <FlowSkeleton />
      <GallerySkeleton />
    </div>
  );
}

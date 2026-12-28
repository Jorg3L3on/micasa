import { PanelCardSkeleton } from '@/components/loading/page-skeletons';

export const GOAL_GRID_CLASS =
  'grid grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-2 sm:gap-4 xl:grid-cols-3';

/** Goal list: cards as tall as `GoalListCard`. */
export const GoalCardsSkeleton = () => (
  <div className={GOAL_GRID_CLASS} aria-busy="true" aria-label="Cargando metas">
    {Array.from({ length: 3 }).map((_, index) => (
      <PanelCardSkeleton key={index} bodyClassName="h-28" />
    ))}
  </div>
);

/** Goal page: the goal, then its movements. */
export const GoalDetailSkeleton = () => (
  <div className="space-y-5" aria-busy="true" aria-label="Cargando meta">
    <PanelCardSkeleton bodyClassName="h-24" />
    <PanelCardSkeleton bodyClassName="h-14" />
    <PanelCardSkeleton bodyClassName="h-40" />
  </div>
);

import { Skeleton } from '@/components/ui/skeleton';
import { MONTHLY_LIQUID_PANEL_CLASS } from '@/components/monthly/monthly-panel-shell';
import { cn } from '@/lib/utils';

/**
 * Silhouette of a planner card: glass shell, icon pill, two header lines and
 * a body. Every Panel financiero loading state uses it so nothing jumps when
 * the real card lands.
 */
export const PanelCardSkeleton = ({
  bodyClassName = 'h-24',
  className,
}: {
  bodyClassName?: string;
  className?: string;
}) => (
  <div
    className={cn(MONTHLY_LIQUID_PANEL_CLASS, 'space-y-4 p-3 sm:p-4', className)}
    aria-hidden
  >
    <div className="flex items-center gap-2.5">
      <Skeleton className="size-8 shrink-0 rounded-xl" />
      <div className="flex-1 space-y-2">
        <Skeleton className="h-3 w-32 rounded-full" />
        <Skeleton className="h-2.5 w-48 rounded-full" />
      </div>
    </div>
    <Skeleton className={cn('w-full rounded-xl', bodyClassName)} />
  </div>
);

const Row = ({ className }: { className?: string }) => (
  <Skeleton className={className ?? 'h-12 w-full rounded-xl'} />
);

/** Planner: period band plus two fortnight columns. */
export const PlannerPageSkeleton = () => (
  <div className="space-y-5" aria-busy="true" aria-label="Cargando panel">
    <Skeleton className="h-16 w-full rounded-2xl" />
    <div className="grid gap-6 xl:grid-cols-[minmax(0,2fr)_minmax(280px,1fr)] xl:items-start">
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3 sm:gap-4">
          <PanelCardSkeleton bodyClassName="h-8" />
          <PanelCardSkeleton bodyClassName="h-8" />
        </div>
        <PanelCardSkeleton bodyClassName="h-28" />
        <PanelCardSkeleton bodyClassName="h-64" />
      </div>
      <div className="flex flex-col gap-5">
        <PanelCardSkeleton bodyClassName="h-56" />
        <PanelCardSkeleton bodyClassName="h-40" />
        <PanelCardSkeleton bodyClassName="h-36" />
      </div>
    </div>
  </div>
);

/** Collection of cards (billeteras, metas, préstamos). */
export const CollectionCardsSkeleton = () => (
  <div className="space-y-5" aria-busy="true" aria-label="Cargando lista">
    <Skeleton className="h-10 w-full max-w-md rounded-full" />
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
      {Array.from({ length: 3 }).map((_, index) => (
        <Skeleton key={index} className="h-56 rounded-2xl" />
      ))}
    </div>
  </div>
);

/** Collection table (operaciones). */
export const CollectionTableSkeleton = () => (
  <div className="space-y-4" aria-busy="true" aria-label="Cargando tabla">
    <Skeleton className="h-10 w-64 rounded-full" />
    <div className="space-y-2 rounded-xl border border-border/60 bg-card p-4">
      {Array.from({ length: 6 }).map((_, index) => (
        <Row key={index} />
      ))}
    </div>
  </div>
);

/** One object: hero then sections. */
export const DetailPageSkeleton = () => (
  <div className="space-y-5" aria-busy="true" aria-label="Cargando detalle">
    <Skeleton className="mx-auto h-48 w-full max-w-md rounded-2xl" />
    <Skeleton className="h-24 w-full rounded-2xl" />
    <Skeleton className="h-40 w-full rounded-2xl" />
  </div>
);

/** Settings catalogs. */
export const SettingsPageSkeleton = () => (
  <div className="space-y-4" aria-busy="true" aria-label="Cargando configuración">
    <Skeleton className="h-9 w-48 rounded-full" />
    <div className="space-y-2 rounded-xl border border-border/60 bg-card p-4">
      {Array.from({ length: 5 }).map((_, index) => (
        <Row key={index} className="h-14 w-full rounded-xl" />
      ))}
    </div>
  </div>
);

/**
 * Gastos / Ingresos programados: summary card (cells from md, two columns
 * below), the quincena control and rows shaped like `ScheduledRow`.
 */
export const ScheduledListSkeleton = ({ label }: { label: string }) => (
  <div className="flex flex-col gap-4 md:gap-5" aria-busy="true" aria-label={label}>
    <div className="overflow-hidden rounded-xl border border-border/60 bg-card">
      <div className="grid grid-cols-2 divide-x divide-border/60 md:grid-cols-4">
        {Array.from({ length: 4 }).map((_, index) => (
          <div
            key={index}
            className={cn('space-y-2 px-3.5 py-3 md:px-5 md:py-4', index > 1 && 'hidden md:block')}
          >
            <Skeleton className="h-2.5 w-20 rounded-full" />
            <Skeleton className="h-6 w-28 rounded-md" />
            <Skeleton className="h-2.5 w-24 rounded-full" />
          </div>
        ))}
      </div>
    </div>
    <Skeleton className="h-11 w-full rounded-full md:h-10 md:w-80" />
    <div className="overflow-hidden rounded-xl border border-border/60 bg-card">
      {[
        ['62%', '44%'],
        ['48%', '56%'],
        ['70%', '38%'],
        ['54%', '50%'],
        ['40%', '46%'],
      ].map(([name, line], index) => (
        <div
          key={index}
          className="flex min-h-16 items-center gap-3 border-t border-border/60 px-3.5 first:border-t-0 md:min-h-[60px] md:px-5"
        >
          <Skeleton className="size-10 shrink-0 rounded-xl md:size-9" />
          <div className="min-w-0 flex-1 space-y-2">
            <Skeleton className="h-3 rounded-full" style={{ width: name }} />
            <Skeleton className="h-2.5 rounded-full" style={{ width: line }} />
          </div>
          <Skeleton className="h-3 w-16 shrink-0 rounded-full" />
        </div>
      ))}
    </div>
  </div>
);

/** Create / edit form. */
export const FormPageSkeleton = () => (
  <div className="space-y-4" aria-busy="true" aria-label="Cargando formulario">
    <Skeleton className="h-64 w-full rounded-2xl" />
    <Skeleton className="h-11 w-full rounded-xl" />
  </div>
);

/** Préstamos: summary strip (Avance tile from md) plus two lender cards. */
/** Same shapes as the page: total, quincena (phone), chart (desktop), lender rows. */
export const LoansListSkeleton = () => (
  <div
    className="flex flex-col gap-3 xl:grid xl:grid-cols-6 xl:items-start xl:gap-4"
    aria-busy="true"
    aria-label="Cargando préstamos"
  >
    <div className={cn(MONTHLY_LIQUID_PANEL_CLASS, 'space-y-3 p-3.5 xl:col-span-3 xl:h-full xl:p-5')}>
      <Skeleton className="h-3 w-28" />
      <Skeleton className="h-9 w-52" />
      <Skeleton className="h-3.5 w-full rounded-full" />
      <Skeleton className="h-3 w-40" />
    </div>
    <Skeleton className="h-[4.75rem] rounded-2xl xl:hidden" />
    <Skeleton className="h-64 rounded-2xl max-xl:hidden xl:col-span-3" />
    <div className="flex flex-col gap-2.5 xl:col-span-4">
      {Array.from({ length: 5 }, (_, index) => (
        <div
          key={index}
          className={cn(
            MONTHLY_LIQUID_PANEL_CLASS,
            'flex h-[4.25rem] items-center gap-2.5 px-3 md:h-[4.5rem] md:px-4',
          )}
        >
          <Skeleton className="size-11 shrink-0 rounded-full" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-4 w-28" />
            <Skeleton className="h-3 w-20" />
          </div>
          <Skeleton className="h-5 w-24" />
        </div>
      ))}
    </div>
    <Skeleton className="h-72 rounded-2xl max-xl:hidden xl:col-span-2" />
  </div>
);

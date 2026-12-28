import type { ReactNode } from 'react';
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
      <div className="min-w-0 flex-1 space-y-2">
        <Skeleton className="h-3 w-32 rounded-full" />
        <Skeleton className="h-2.5 w-48 rounded-full" />
      </div>
    </div>
    <Skeleton className={cn('w-full rounded-xl', bodyClassName)} />
  </div>
);

/** Glass shell of a card without a header. */
const GlassBone = ({ className, children }: { className?: string; children?: ReactNode }) => (
  <div className={cn(MONTHLY_LIQUID_PANEL_CLASS, className)}>{children}</div>
);

const Row = ({ className }: { className?: string }) => (
  <Skeleton className={className ?? 'h-12 w-full rounded-xl'} />
);

/** Planner: period band plus two fortnight columns. */
export const PlannerPageSkeleton = () => (
  <div className="space-y-5" aria-busy="true" aria-label="Cargando panel">
    <GlassBone className="h-16 w-full" />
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
        <PanelCardSkeleton key={index} bodyClassName="h-36" />
      ))}
    </div>
  </div>
);

/** Collection table (operaciones). */
export const CollectionTableSkeleton = () => (
  <div className="space-y-4" aria-busy="true" aria-label="Cargando tabla">
    <Skeleton className="h-10 w-64 rounded-full" />
    <GlassBone className="space-y-2 p-3 sm:p-4">
      {Array.from({ length: 6 }).map((_, index) => (
        <Row key={index} />
      ))}
    </GlassBone>
  </div>
);

/** One object: hero then sections. */
export const DetailPageSkeleton = () => (
  <div className="space-y-5" aria-busy="true" aria-label="Cargando detalle">
    <GlassBone className="mx-auto h-48 w-full max-w-md" />
    <PanelCardSkeleton bodyClassName="h-10" />
    <PanelCardSkeleton bodyClassName="h-28" />
  </div>
);

/** Settings catalogs. */
export const SettingsPageSkeleton = () => (
  <div className="space-y-4" aria-busy="true" aria-label="Cargando configuración">
    <Skeleton className="h-9 w-48 rounded-full" />
    <GlassBone className="space-y-2 p-3 sm:p-4">
      {Array.from({ length: 5 }).map((_, index) => (
        <Row key={index} className="h-14 w-full rounded-xl" />
      ))}
    </GlassBone>
  </div>
);

/**
 * Gastos / Ingresos programados: summary card (cells from md, two columns
 * below), the quincena control and rows shaped like `ScheduledRow`.
 */
export const ScheduledListSkeleton = ({ label }: { label: string }) => (
  <div className="flex flex-col gap-4 md:gap-5" aria-busy="true" aria-label={label}>
    <GlassBone className="overflow-hidden">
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
    </GlassBone>
    <Skeleton className="h-11 w-full rounded-full md:h-10 md:w-80" />
    <GlassBone className="overflow-hidden">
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
    </GlassBone>
  </div>
);

/** Create / edit form. */
export const FormPageSkeleton = () => (
  <div className="space-y-4" aria-busy="true" aria-label="Cargando formulario">
    <GlassBone className="space-y-2 p-3 sm:p-4">
      {Array.from({ length: 4 }).map((_, index) => (
        <Row key={index} />
      ))}
    </GlassBone>
    <Skeleton className="h-11 w-full rounded-xl" />
  </div>
);

/** Préstamos: summary strip (Avance tile from md) plus two lender cards. */
export const LoansListSkeleton = () => (
  <div className="space-y-3" aria-busy="true" aria-label="Cargando préstamos">
    <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
      <GlassBone className="col-span-2 h-[5.5rem] md:col-span-1" />
      <GlassBone className="h-[5.5rem]" />
      <GlassBone className="h-[5.5rem]" />
      <GlassBone className="hidden h-[5.5rem] md:block" />
    </div>
    <PanelCardSkeleton bodyClassName="h-40" />
    <PanelCardSkeleton bodyClassName="h-28" />
  </div>
);

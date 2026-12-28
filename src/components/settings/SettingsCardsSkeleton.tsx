import { PanelCardSkeleton } from '@/components/loading/page-skeletons';
import { SkeletonExit } from '@/components/view-transition/SuspenseReveal';
import { cn } from '@/lib/utils';

/** Card shells while a Configuración section loads; one body height per card. `narrow` is the width of Cuenta and Miembros. */
export const SettingsCardsSkeleton = ({ cards, narrow = false }: { cards: readonly string[]; narrow?: boolean }) => (
  <SkeletonExit>
    <div className={cn('space-y-5', narrow && 'max-w-2xl')} aria-busy="true" aria-label="Cargando">
      {cards.map((bodyClassName, index) => (
        <PanelCardSkeleton key={index} bodyClassName={bodyClassName} />
      ))}
    </div>
  </SkeletonExit>
);

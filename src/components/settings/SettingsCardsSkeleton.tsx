import { PanelCardSkeleton } from '@/components/loading/page-skeletons';
import { SkeletonExit } from '@/components/view-transition/SuspenseReveal';

/** Card shells while a Configuración section loads; one body height per card. */
export const SettingsCardsSkeleton = ({ cards }: { cards: readonly string[] }) => (
  <SkeletonExit>
    <div className="space-y-5" aria-busy="true" aria-label="Cargando">
      {cards.map((bodyClassName, index) => (
        <PanelCardSkeleton key={index} bodyClassName={bodyClassName} />
      ))}
    </div>
  </SkeletonExit>
);

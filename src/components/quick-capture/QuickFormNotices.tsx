import Link from 'next/link';
import { Button } from '@/components/ui/button';
import {
  OVERLAY_SECONDARY_BUTTON_CLASS,
  OverlayErrorBanner,
  OverlayHint,
} from '@/components/overlay/overlay-form';

const INLINE_ACTION_CLASS =
  'relative font-medium text-primary-text underline-offset-4 before:absolute before:-inset-x-2 before:-inset-y-3.5 hover:underline focus-visible:rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50';

/** The sheet opened with what was typed before. */
export const DraftNotice = ({ onStartOver }: { onStartOver: () => void }) => (
  <OverlayHint className="flex flex-wrap items-center gap-x-2">
    <span>Sigue lo que ya habías escrito.</span>
    <button type="button" className={INLINE_ACTION_CLASS} onClick={onStartOver}>
      Empezar de nuevo
    </button>
  </OverlayHint>
);

export const CatalogErrorNotice = () => (
  <OverlayErrorBanner>No se pudieron cargar las categorías y billeteras.</OverlayErrorBanner>
);

export const CatalogRetryButton = ({ onRetry }: { onRetry: () => void }) => (
  <Button
    type="button"
    variant="ghost"
    className={OVERLAY_SECONDARY_BUTTON_CLASS}
    onClick={onRetry}
  >
    Reintentar
  </Button>
);

export const NoWalletNotice = () => (
  <OverlayHint role="status">
    Necesitas una billetera de efectivo o débito.{' '}
    <Link href="/wallets" className={INLINE_ACTION_CLASS}>
      Crear billetera
    </Link>
  </OverlayHint>
);

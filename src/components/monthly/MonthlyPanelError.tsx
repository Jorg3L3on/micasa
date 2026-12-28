'use client';

import { ErrorBanner } from '@/components/error-banner';
import { useRetryFailedScreen } from '@/hooks/use-retry-failed-screen';

export const MonthlyPanelError = () => {
  useRetryFailedScreen();
  return (
    <ErrorBanner>
      <p className="font-medium">No se pudo cargar el panel financiero</p>
      <p className="mt-1">
        La información financiera no se muestra con valores de respaldo para evitar lecturas incorrectas. Recarga la página o intenta de nuevo más tarde.
      </p>
    </ErrorBanner>
  );
};

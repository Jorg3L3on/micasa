'use client';

import { useEffect } from 'react';
import { PageState } from '@/components/glass/PageState';
import { useRetryFailedScreen } from '@/hooks/use-retry-failed-screen';
import { getCurrentMonthlyPanelHref } from '@/lib/fortnight-calendar';

type AppErrorScreenProps = {
  error: Error & { digest?: string };
  reset: () => void;
};

/** Error of a route boundary: what happened, retry, and a way home. */
export const AppErrorScreen = ({ error, reset }: AppErrorScreenProps) => {
  const retry = useRetryFailedScreen(reset);

  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <div className="py-6 sm:py-10">
      <PageState
        kind="error"
        title="Algo salió mal"
        description="No mostramos los datos de esta pantalla para evitar una lectura incorrecta."
        onRetry={retry}
        action={{ label: 'Volver al panel', href: getCurrentMonthlyPanelHref() }}
      />
    </div>
  );
};

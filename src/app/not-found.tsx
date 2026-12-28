import type { Metadata } from 'next';
import { PageState } from '@/components/glass/PageState';
import { getCurrentMonthlyPanelHref } from '@/lib/fortnight-calendar';

export const metadata: Metadata = {
  title: 'Página no encontrada',
};

export default function NotFound() {
  return (
    <main className="flex min-h-svh items-center justify-center p-6">
      <PageState
        kind="not-found"
        title="No encontramos esta página"
        description="Puede que el enlace esté roto o que la página ya no exista."
        action={{ label: 'Volver al panel', href: getCurrentMonthlyPanelHref() }}
      />
    </main>
  );
}

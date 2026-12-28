import type { Metadata } from 'next';
import { MicasaMark } from '@/components/brand/micasa-mark';
import { PageState } from '@/components/glass/PageState';

export const metadata: Metadata = {
  title: 'Página no encontrada',
};

/** `/` is the landing for a guest and the panel for a signed-in person. */
export default function NotFound() {
  return (
    <main className="flex min-h-svh flex-col items-center justify-center gap-6 p-6">
      <MicasaMark className="size-11" />
      <PageState
        kind="not-found"
        title="No encontramos esta página"
        description="Puede que el enlace esté roto o que la página ya no exista."
        action={{ label: 'Volver al inicio', href: '/' }}
      />
    </main>
  );
}

import { documentTitle } from '@/lib/document-title';

export const metadata = documentTitle('Análisis', {
  description:
    'Cuánto pagas de deudas cada mes, qué debes hoy y si te alcanza para una compra.',
});

export default function LiquidityLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}

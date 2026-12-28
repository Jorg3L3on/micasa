import type { StatementImportProvider } from '@/generated/prisma/client';

export const STATEMENT_IMPORT_PROVIDER_LABELS: Record<StatementImportProvider, string> = {
  MERCADO_PAGO: 'Mercado Pago',
  CA_DEPARTAMENTAL: 'C&A Departamental',
  CA_EFECTIVO: 'C&A Efectivo',
  DIDI_CARD: 'DiDi Card',
  LIVERPOOL: 'Liverpool',
};

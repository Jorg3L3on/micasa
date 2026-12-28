import { describe, expect, it } from 'vitest';
import { incomeLabel } from '@/lib/finance/income-label';

describe('incomeLabel', () => {
  const scheduled = { templateName: 'Nómina A', templateSource: 'ACME' };
  it('names a scheduled income after its template', () => {
    expect(incomeLabel({ ...scheduled, source: 'ACME' })).toBe('Nómina A');
    expect(incomeLabel({ ...scheduled, source: null })).toBe('Nómina A');
  });
  it('shows the new name once it is renamed', () => {
    expect(incomeLabel({ ...scheduled, source: 'Aguinaldo' })).toBe('Aguinaldo');
  });
  it('falls back for an income with no name at all', () => {
    expect(incomeLabel({ source: 'Venta', templateName: null, templateSource: null })).toBe('Venta');
    expect(incomeLabel({ source: null, templateName: null, templateSource: null })).toBe('Ingreso');
  });
});

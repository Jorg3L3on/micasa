import { describe, expect, it } from 'vitest';
import { debtAfterImport } from './debt-after-import';

describe('debtAfterImport', () => {
  it('is the statement total where the total replaces the debt', () => {
    expect(debtAfterImport('DIDI_CARD', 2657.9)).toBe(2657.9);
    expect(debtAfterImport('MERCADO_PAGO', 0)).toBe(0);
  });

  it('is unknown without a total, or when the bank uses another balance', () => {
    expect(debtAfterImport('DIDI_CARD', null)).toBeNull();
    expect(debtAfterImport('LIVERPOOL', 500)).toBeNull();
    expect(debtAfterImport('CA_EFECTIVO', 500)).toBeNull();
  });
});

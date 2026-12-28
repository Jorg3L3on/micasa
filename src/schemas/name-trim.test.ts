import { describe, expect, it } from 'vitest';
import { requiredStringSchema } from '@/schemas/common.schema';
import { quickExpenseSchema, quickIncomeSchema } from '@/schemas/transaction.schema';

describe('names', () => {
  it('are saved without the spaces around them', () => {
    expect(requiredStringSchema.parse('  Café  ')).toBe('Café');
    expect(quickExpenseSchema.shape.name.parse('Uber ')).toBe('Uber');
    expect(quickIncomeSchema.shape.name.parse(' Venta')).toBe('Venta');
  });

  it('cannot be only spaces', () => {
    expect(requiredStringSchema.safeParse('   ').success).toBe(false);
  });
});

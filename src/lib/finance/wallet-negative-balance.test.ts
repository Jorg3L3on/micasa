import { describe, expect, it } from 'vitest';
import { assertWalletBalanceAllowed } from '@/lib/finance/wallet.service';
import { updateWalletSchema } from '@/schemas/wallet.schema';

describe('negative wallet balance', () => {
  it('allows it on cash and debit', () => {
    expect(() => assertWalletBalanceAllowed('CASH', -50)).not.toThrow();
    expect(() => assertWalletBalanceAllowed('DEBIT_CARD', -50)).not.toThrow();
  });

  it('rejects it on goals and cards', () => {
    for (const type of ['GOAL', 'CREDIT_CARD', 'DEPARTMENT_STORE_CARD'] as const) {
      expect(() => assertWalletBalanceAllowed(type, -1)).toThrow(
        /saldo negativo/,
      );
    }
  });

  it('accepts a negative amount in the update schema', () => {
    expect(updateWalletSchema.parse({ amount: -100 }).amount).toBe(-100);
  });
});

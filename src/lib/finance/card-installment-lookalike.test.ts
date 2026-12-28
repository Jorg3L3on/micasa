import { describe, expect, it } from 'vitest';
import {
  findLookalikeInstallment,
  lookalikeInstallmentMessage,
} from '@/lib/finance/card-installment-lookalike';

const plan = { name: 'Laptop', monthlyAmount: 1000, totalInstallments: 12 };

describe('a purchase a meses written twice', () => {
  it('is found by its cuotas, even with some cents of difference', () => {
    expect(findLookalikeInstallment({ monthlyAmount: 1000.4, totalInstallments: 12 }, [plan])).toBe(plan);
  });

  it('is not guessed with other months, another amount or an empty form', () => {
    expect(findLookalikeInstallment({ monthlyAmount: 1000, totalInstallments: 6 }, [plan])).toBeNull();
    expect(findLookalikeInstallment({ monthlyAmount: 1010, totalInstallments: 12 }, [plan])).toBeNull();
    expect(findLookalikeInstallment({ monthlyAmount: 0, totalInstallments: NaN }, [plan])).toBeNull();
  });

  it('is named in the warning', () => {
    expect(lookalikeInstallmentMessage(plan, 'plan')).toBe(
      'Ya hay un plan de 12 meses de $1,000.00: Laptop. Si es la misma compra, no la agregues: contaría doble.',
    );
  });
});

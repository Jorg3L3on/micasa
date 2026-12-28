import { describe, expect, it } from 'vitest';
import {
  budgetBasicsSchema,
  createAllocationDraft,
  findAllocationProblem,
  resolveAllocations,
} from '@/components/BudgetFields';

const food = { wallet_id: 1, category_id: 10 };
const fuel = { wallet_id: 1, category_id: 11 };

describe('budget allocations', () => {
  it('gives the whole budget to a single allocation, whatever it had before', () => {
    const rows = [createAllocationDraft({ ...food, amount: 900 })];
    expect(findAllocationProblem(rows, 9000, [])).toBeNull();
    expect(resolveAllocations(rows, 9000)).toEqual([{ ...food, amount: 9000 }]);
  });

  it('asks for a wallet and a category', () => {
    expect(findAllocationProblem([createAllocationDraft()], 100, [])).toContain('Elige billetera');
    expect(
      findAllocationProblem([createAllocationDraft({ ...food, wallet_id: null })], 100, []),
    ).toBeNull();
  });

  it('says how much is missing or over in a split', () => {
    const rows = [
      createAllocationDraft({ ...food, amount: 60 }),
      createAllocationDraft({ ...fuel, amount: 20 }),
    ];
    expect(findAllocationProblem(rows, 100, [])).toContain('$20.00');
    expect(findAllocationProblem(rows, 70, [])).toContain('Te pasaste por $10.00');
    expect(findAllocationProblem(rows, 80, [])).toBeNull();
  });
});

describe('budgetBasicsSchema', () => {
  it('does not accept a $0 budget', () => {
    const base = { name: 'Súper', frequency: 'WEEKLY', recurrent: true };
    expect(budgetBasicsSchema.safeParse({ ...base, allocated_amount: 0 }).success).toBe(false);
    expect(budgetBasicsSchema.safeParse({ ...base, allocated_amount: 1 }).success).toBe(true);
  });
});

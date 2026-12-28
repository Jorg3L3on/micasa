import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/prisma', () => ({ default: {} }));

import { batchSummary } from '@/lib/server/audit/audit-read.service';

const batch = {
  total: 2,
  creates: 0,
  updates: 2,
  deletes: 0,
  label: null,
  first_entity_type: 'Expense',
  first_entity_label: 'Luz',
  first_action: 'UPDATE' as const,
  entity_types: 2,
};

describe('batchSummary', () => {
  it('counts one more change in singular', () => {
    expect(batchSummary(batch)).toBe('editó Gasto: Luz y 1 cambio más');
    expect(batchSummary({ ...batch, total: 3, updates: 3 })).toBe('editó Gasto: Luz y 2 cambios más');
  });

  it('reads a sign-up as the person creating their account', () => {
    expect(batchSummary({ ...batch, total: 3, creates: 3, updates: 0, label: 'Registro' })).toMatch(/^creó su cuenta · /);
  });
});

import { beforeEach, describe, expect, it, vi } from 'vitest';

const { prismaMock, DELEGATES } = vi.hoisted(() => {
  const names = [
    'expense',
    'expenseTemplate',
    'incomeTemplate',
    'income',
    'creditCardPayment',
    'loan',
    'loanPayment',
    'lenderPayment',
    'creditCardStatementImport',
    'creditCardPaymentPlan',
    'creditCardScheduledPayment',
    'creditCardInstallmentPlan',
    'budgetAllocation',
    'budgetFortnightAdjustmentAllocation',
    'walletTransfer',
  ];
  const mock: Record<string, unknown> = {
    wallet: { findFirst: vi.fn(), delete: vi.fn() },
  };
  for (const n of names) mock[n] = { findFirst: vi.fn() };
  return { prismaMock: mock as Record<string, { findFirst: ReturnType<typeof vi.fn>; delete: ReturnType<typeof vi.fn> }>, DELEGATES: names };
});

vi.mock('@/lib/prisma', () => ({ default: prismaMock }));

import { deleteWalletIfUnusedForOwner } from '@/lib/finance/wallet.service';

const ownerFilter = { user_id: 1, house_id: null } as const;

describe('deleteWalletIfUnusedForOwner', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    prismaMock.wallet.findFirst.mockResolvedValue({ id: 5 });
    for (const n of DELEGATES) prismaMock[n].findFirst.mockResolvedValue(null);
  });

  it('borra una billetera sin registros', async () => {
    await deleteWalletIfUnusedForOwner(5, ownerFilter);
    expect(prismaMock.wallet.delete).toHaveBeenCalledWith({ where: { id: 5 } });
  });

  it.each(DELEGATES)('rechaza con WALLET_IN_USE si hay registros en %s', async (name) => {
    prismaMock[name].findFirst.mockResolvedValue({ id: 1 });
    await expect(deleteWalletIfUnusedForOwner(5, ownerFilter)).rejects.toMatchObject({
      code: 'WALLET_IN_USE',
      status: 400,
    });
    expect(prismaMock.wallet.delete).not.toHaveBeenCalled();
  });

  it('el mensaje nombra solo lo que bloquea', async () => {
    for (const n of ['income', 'walletTransfer', 'budgetFortnightAdjustmentAllocation']) {
      prismaMock[n].findFirst.mockResolvedValue({ id: 1 });
    }
    await expect(deleteWalletIfUnusedForOwner(5, ownerFilter)).rejects.toMatchObject({
      message:
        'La billetera no puede eliminarse porque tiene ingresos, transferencias y ajustes de presupuesto. Desactívala desde Editar si ya no la usas.',
    });
  });
});

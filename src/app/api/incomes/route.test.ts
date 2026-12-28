import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  getOwnerContext,
  incomeFindFirst,
  walletFindFirst,
  categoryFindFirst,
  incomeUpdate,
  incomeTemplateFindFirst,
  incomeTemplateUpdate,
  incomeCreate,
  resolveOrCreateFortnight,
  transactionFn,
  applyWalletAmountDelta,
  fortnightFindUnique,
} = vi.hoisted(() => ({
  getOwnerContext: vi.fn(),
  incomeFindFirst: vi.fn(),
  walletFindFirst: vi.fn(),
  categoryFindFirst: vi.fn(),
  incomeUpdate: vi.fn(),
  incomeTemplateFindFirst: vi.fn(),
  incomeTemplateUpdate: vi.fn(),
  incomeCreate: vi.fn(),
  resolveOrCreateFortnight: vi.fn(),
  transactionFn: vi.fn(),
  applyWalletAmountDelta: vi.fn(),
  fortnightFindUnique: vi.fn(),
}));

vi.mock('@/lib/server/get-owner-context', () => ({
  getOwnerContext,
}));

vi.mock('@/lib/prisma', () => ({
  default: {
    income: {
      findFirst: incomeFindFirst,
      create: incomeCreate,
      update: incomeUpdate,
    },
    wallet: { findFirst: walletFindFirst },
    category: { findFirst: categoryFindFirst },
    fortnight: { findUnique: fortnightFindUnique },
    $transaction: transactionFn,
  },
}));

vi.mock('@/lib/fortnights', () => ({
  resolveOrCreateFortnight,
}));

vi.mock('@/lib/finance/wallet-accounting', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@/lib/finance/wallet-accounting')>();
  return {
    ...actual,
    applyWalletAmountDelta,
  };
});

import { DELETE, POST, PUT } from './route';
import {
  INCOME_WALLET_REQUIRED_MESSAGE,
  INCOME_WALLET_TYPE_MESSAGE,
} from '@/lib/finance/income.service';

const ownerContext = {
  userId: 1,
  ownerType: 'user' as const,
  ownerId: 1,
  ownerFilter: { user_id: 1, house_id: null },
  role: 'owner' as const,
};

const putIncome = (body: unknown) =>
  PUT(
    new Request('http://localhost/api/incomes?id=12', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }) as Parameters<typeof PUT>[0],
  );

describe('PUT /api/incomes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getOwnerContext.mockResolvedValue(ownerContext);
    incomeFindFirst.mockResolvedValue({
      id: 12,
      amount: 10000,
      wallet_id: null,
      category_id: 3,
      source: 'Nómina',
    });
    transactionFn.mockImplementation(async (fn: (tx: unknown) => unknown) =>
      fn({
        income: { update: incomeUpdate },
        incomeTemplate: {
          findFirst: incomeTemplateFindFirst,
          update: incomeTemplateUpdate,
        },
      }),
    );
    categoryFindFirst.mockResolvedValue({
      id: 4,
      kind: 'INCOME',
      active: true,
    });
    incomeUpdate.mockResolvedValue({
      id: 12,
      amount: 12500,
      source: 'Nómina',
      received_at: new Date('2026-09-15T12:00:00.000Z'),
      fortnight_id: 4,
      income_template_id: null,
      wallet_id: 7,
      category_id: 3,
    });
  });

  it('returns 400 when a legacy income is saved without a wallet', async () => {
    const response = await putIncome({ amount: 12500 });
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body.error).toBe(INCOME_WALLET_REQUIRED_MESSAGE);
    expect(transactionFn).not.toHaveBeenCalled();
  });

  it('saves the amount and the assigned cash wallet together', async () => {
    walletFindFirst.mockResolvedValue({ id: 7, type: 'CASH' });

    const response = await putIncome({ amount: 12500, wallet_id: 7 });
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.wallet_id).toBe(7);
    expect(body.amount).toBe(12500);
    expect(applyWalletAmountDelta).toHaveBeenCalledWith(
      expect.anything(),
      7,
      12500,
    );
    expect(incomeUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          amount: 12500,
          wallet_id: 7,
        }),
      }),
    );
  });

  it('adds only the difference when the defined wallet was already credited', async () => {
    incomeFindFirst.mockResolvedValue({
      id: 12,
      amount: 12500,
      wallet_id: 7,
      wallet_credited: true,
      category_id: 3,
      source: 'Nómina',
    });
    walletFindFirst.mockResolvedValue({ id: 7, type: 'CASH' });

    const response = await putIncome({ amount: 13000, wallet_id: 7 });

    expect(response.status).toBe(200);
    expect(applyWalletAmountDelta).toHaveBeenCalledWith(
      expect.anything(),
      7,
      500,
    );
  });

  it('updates only the amount of an uncredited planned income', async () => {
    incomeFindFirst.mockResolvedValue({
      id: 12,
      amount: 15000,
      wallet_id: null,
      wallet_credited: false,
      category_id: null,
      income_template_id: 5,
      source: 'Salario',
    });
    incomeUpdate.mockResolvedValue({
      id: 12,
      amount: 17500,
      source: 'Salario',
      received_at: new Date('2026-09-15T12:00:00.000Z'),
      fortnight_id: 4,
      income_template_id: 5,
      wallet_id: null,
      wallet_credited: false,
      category_id: null,
    });

    const response = await putIncome({ amount: 17500, planned: true });
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.amount).toBe(17500);
    expect(incomeUpdate).toHaveBeenCalledWith({
      where: { id: 12 },
      data: { amount: 17500 },
    });
    expect(transactionFn).not.toHaveBeenCalled();
    expect(applyWalletAmountDelta).not.toHaveBeenCalled();
    expect(incomeTemplateUpdate).not.toHaveBeenCalled();
  });

  it('keeps applying the wallet delta when a planned edit hits a credited income', async () => {
    incomeFindFirst.mockResolvedValue({
      id: 12,
      amount: 12500,
      wallet_id: 7,
      wallet_credited: true,
      category_id: 3,
      source: 'Nómina',
    });
    walletFindFirst.mockResolvedValue({ id: 7, type: 'CASH' });

    const response = await putIncome({ amount: 13000, planned: true });

    expect(response.status).toBe(200);
    expect(transactionFn).toHaveBeenCalled();
    expect(applyWalletAmountDelta).toHaveBeenCalledWith(
      expect.anything(),
      7,
      500,
    );
  });
});

describe('POST /api/incomes planned', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getOwnerContext.mockResolvedValue(ownerContext);
    categoryFindFirst.mockResolvedValue({
      id: 4,
      kind: 'INCOME',
      active: true,
    });
    resolveOrCreateFortnight.mockResolvedValue({ id: 10 });
    walletFindFirst.mockResolvedValue({ id: 7, type: 'CASH' });
    incomeCreate.mockResolvedValue({
      id: 21,
      amount: 800,
      source: 'Bono',
      received_at: new Date('2026-09-20T12:00:00.000Z'),
      fortnight_id: 10,
      income_template_id: null,
      wallet_id: 7,
      category_id: 4,
    });
  });

  it('stores the wallet on the fortnight income without crediting it', async () => {
    const response = await POST(
      new Request('http://localhost/api/incomes?ownerType=user&ownerId=1', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          amount: 800,
          source: 'Bono',
          received_at: '2026-09-20',
          category_id: 4,
          wallet_id: 7,
          planned: true,
        }),
      }) as Parameters<typeof POST>[0],
    );
    const body = await response.json();

    expect(response.status).toBe(201);
    expect(body.wallet_id).toBe(7);
    expect(body.amount).toBe(800);
    expect(applyWalletAmountDelta).not.toHaveBeenCalled();
    expect(walletFindFirst).toHaveBeenCalled();
    expect(incomeCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          fortnight_id: 10,
          amount: 800,
          wallet_id: 7,
          category_id: 4,
          source: 'Bono',
        }),
      }),
    );
  });
});

describe('POST /api/incomes credited', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getOwnerContext.mockResolvedValue(ownerContext);
    categoryFindFirst.mockResolvedValue({ id: 4, kind: 'INCOME', active: true });
    fortnightFindUnique.mockResolvedValue({
      id: 10,
      user_id: 1,
      house_id: null,
      year: 2026,
      month: 9,
      period: 'SECOND',
    });
  });

  it.each(['GOAL', 'CREDIT_CARD'])(
    'rejects a %s wallet like the edit path does',
    async (type) => {
      walletFindFirst.mockResolvedValue({ id: 7, type });

      const response = await POST(
        new Request('http://localhost/api/incomes?ownerType=user&ownerId=1', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            amount: 800,
            received_at: '2026-09-20',
            category_id: 4,
            fortnight_id: 10,
            wallet_id: 7,
          }),
        }) as Parameters<typeof POST>[0],
      );

      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: INCOME_WALLET_TYPE_MESSAGE });
      expect(transactionFn).not.toHaveBeenCalled();
      expect(applyWalletAmountDelta).not.toHaveBeenCalled();
    },
  );
});

describe('DELETE /api/incomes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getOwnerContext.mockResolvedValue(ownerContext);
  });

  it('reverses the wallet credit and deletes the income', async () => {
    incomeFindFirst.mockResolvedValue({
      id: 12,
      amount: 500,
      source: 'Nómina',
      wallet_id: 3,
      wallet_credited: true,
    });
    const tx = {
      income: { findFirst: incomeFindFirst, delete: vi.fn().mockResolvedValue({}) },
    };
    transactionFn.mockImplementation(async (fn: (t: unknown) => unknown) => fn(tx));

    const res = await DELETE(
      new Request('http://localhost/api/incomes?id=12', {
        method: 'DELETE',
      }) as Parameters<typeof DELETE>[0],
    );

    expect(res.status).toBe(200);
    expect(applyWalletAmountDelta).toHaveBeenCalledWith(tx, 3, -500);
    expect(tx.income.delete).toHaveBeenCalledWith({
      where: { id: 12, amount: 500, wallet_id: 3, wallet_credited: true },
    });
  });

  it.each([
    ['the manual override', { source: '__OVERRIDE__' }, /ajuste manual/],
    ['an income from a transfer', { transferAsHouse: { id: 4 } }, /transferencia/],
  ])('keeps %s and moves nothing', async (_label, extra, message) => {
    incomeFindFirst.mockResolvedValue({
      id: 12, amount: 500, source: 'Nómina', wallet_id: 3, wallet_credited: true, ...extra,
    });
    const tx = { income: { findFirst: incomeFindFirst, delete: vi.fn() } };
    transactionFn.mockImplementation(async (fn: (t: unknown) => unknown) => fn(tx));
    const res = await DELETE(
      new Request('http://localhost/api/incomes?id=12', {
        method: 'DELETE',
      }) as Parameters<typeof DELETE>[0],
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(message);
    expect(tx.income.delete).not.toHaveBeenCalled();
    expect(applyWalletAmountDelta).not.toHaveBeenCalled();
  });

  it('returns 404 when the income does not exist', async () => {
    incomeFindFirst.mockResolvedValue(null);
    transactionFn.mockImplementation(async (fn: (t: unknown) => unknown) =>
      fn({ income: { findFirst: incomeFindFirst } }),
    );
    const res = await DELETE(
      new Request('http://localhost/api/incomes?id=99', {
        method: 'DELETE',
      }) as Parameters<typeof DELETE>[0],
    );
    expect(res.status).toBe(404);
  });
});

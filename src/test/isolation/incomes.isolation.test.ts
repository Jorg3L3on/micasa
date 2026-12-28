import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  HOUSE_A,
  RESOURCE_ID,
  USER_A,
  USER_B,
  assertIsolationDenied,
  contextUserB,
  forbiddenHouseContext,
  ownerScopedFindFirst,
  paramsOf,
  requestFor,
} from '@/test/isolation/helpers';

const mocks = vi.hoisted(() => ({
  getOwnerContext: vi.fn(),
  income: { findFirst: vi.fn(), update: vi.fn(), delete: vi.fn() },
  wallet: { findFirst: vi.fn(), update: vi.fn() },
  category: { findFirst: vi.fn() },
}));

vi.mock('@/lib/server/get-owner-context', () => ({ getOwnerContext: mocks.getOwnerContext }));
vi.mock('@/lib/prisma', () => {
  const client = { income: mocks.income, wallet: mocks.wallet, category: mocks.category };
  return {
    default: { ...client, $transaction: (fn: (tx: unknown) => unknown) => fn(client) },
  };
});

import { DELETE } from '@/app/api/incomes/route';
import { GET, PATCH } from '@/app/api/incomes/[id]/route';

const FOREIGN_WALLET = 77;
const income = {
  id: RESOURCE_ID,
  user_id: USER_A,
  house_id: null,
  source: 'SECRET_INCOME_A',
  amount: 999,
  received_at: new Date('2026-12-05T12:00:00Z'),
  fortnight_id: 1,
  category_id: null,
  wallet_id: 1,
  wallet_credited: true,
  transferAsHouse: null,
};

const patch = (body: unknown) =>
  PATCH(requestFor(`/api/incomes/${RESOURCE_ID}`, { method: 'PATCH', body }), {
    params: paramsOf(RESOURCE_ID),
  });
const remove = () =>
  DELETE(
    requestFor('/api/incomes', {
      method: 'DELETE',
      searchParams: { id: String(RESOURCE_ID) },
    }) as Parameters<typeof DELETE>[0],
  );
const expectNothingWritten = () => {
  expect(mocks.income.update).not.toHaveBeenCalled();
  expect(mocks.income.delete).not.toHaveBeenCalled();
  expect(mocks.wallet.update).not.toHaveBeenCalled();
};

describe('isolation: incomes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getOwnerContext.mockResolvedValue(contextUserB);
    mocks.income.findFirst.mockImplementation(ownerScopedFindFirst(income));
    mocks.wallet.findFirst.mockImplementation(
      ownerScopedFindFirst({ id: FOREIGN_WALLET, user_id: USER_A, house_id: null, type: 'CASH' }),
    );
    mocks.category.findFirst.mockResolvedValue(null);
  });

  it('GET /api/incomes/[id] → 404 for an income of User A', async () => {
    const response = await GET(requestFor(`/api/incomes/${RESOURCE_ID}`), {
      params: paramsOf(RESOURCE_ID),
    });
    await assertIsolationDenied(response, 'SECRET_INCOME_A');
  });

  it('PATCH /api/incomes/[id] → 404 and writes nothing', async () => {
    await assertIsolationDenied(await patch({ amount: 1 }), 'SECRET_INCOME_A');
    expectNothingWritten();
  });

  it('DELETE /api/incomes → 404 and writes nothing', async () => {
    await assertIsolationDenied(await remove(), 'SECRET_INCOME_A');
    expectNothingWritten();
  });

  it('refuses to move an own income to a wallet or category of User A', async () => {
    mocks.income.findFirst.mockImplementation(
      ownerScopedFindFirst({ ...income, user_id: USER_B, source: 'Propio' }),
    );
    const toWallet = await patch({ wallet_id: FOREIGN_WALLET });
    expect(toWallet.status).toBe(400);
    expect((await toWallet.json()).error).toMatch(/Billetera no encontrada/);
    expect((await patch({ category_id: 55 })).status).toBeGreaterThanOrEqual(400);
    expectNothingWritten();
  });

  it('a house the user does not belong to → 403', async () => {
    mocks.getOwnerContext.mockResolvedValue(forbiddenHouseContext);
    const response = await PATCH(
      requestFor(`/api/incomes/${RESOURCE_ID}`, {
        method: 'PATCH', ownerType: 'house', ownerId: HOUSE_A, body: { amount: 1 },
      }),
      { params: paramsOf(RESOURCE_ID) },
    );
    expect(response.status).toBe(403);
    expectNothingWritten();
  });
});

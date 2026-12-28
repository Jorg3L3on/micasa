import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  HOUSE_A,
  RESOURCE_ID,
  USER_A,
  USER_B,
  contextUserB,
  forbiddenHouseContext,
  ownerFilterB,
  paramsOf,
  requestFor,
} from '@/test/isolation/helpers';

const {
  getOwnerContext,
  getCreditCardByOwner,
  updateCreditCardForOwner,
  deleteCreditCardForOwner,
  listCreditCardPaymentsByOwner,
  findFirstWallet,
  findManyImports,
  findFirstOwned,
  findManyOwned,
  writeOwned,
  authMock,
} = vi.hoisted(() => ({
  getOwnerContext: vi.fn(),
  getCreditCardByOwner: vi.fn(),
  updateCreditCardForOwner: vi.fn(),
  deleteCreditCardForOwner: vi.fn(),
  listCreditCardPaymentsByOwner: vi.fn(),
  findFirstWallet: vi.fn(),
  findManyImports: vi.fn(),
  findFirstOwned: vi.fn(),
  findManyOwned: vi.fn(),
  writeOwned: vi.fn(),
  authMock: vi.fn(),
}));

vi.mock('@/lib/auth', () => ({
  auth: authMock,
}));

vi.mock('@/lib/server/get-owner-context', () => ({
  getOwnerContext,
}));

vi.mock('@/lib/prisma', () => ({
  default: {
    wallet: { findFirst: findFirstWallet },
    creditCardStatementImport: { findMany: findManyImports },
    expense: { findFirst: findFirstOwned, findMany: findManyOwned, update: writeOwned },
    creditCardInstallmentPlan: { findFirst: findFirstOwned, findMany: findManyOwned },
    $transaction: writeOwned,
  },
}));

vi.mock('@/lib/finance/credit-card.service', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@/lib/finance/credit-card.service')>();
  return {
    ...actual,
    getCreditCardByOwner,
    updateCreditCardForOwner,
    deleteCreditCardForOwner,
    listCreditCardPaymentsByOwner,
  };
});

import { DELETE, GET, PATCH } from '@/app/api/credit-cards/[id]/route';
import { GET as getPayments } from '@/app/api/credit-cards/[id]/payments/route';
import { DELETE as undoPlan } from '@/app/api/credit-cards/[id]/installment-plans/[planId]/settle/route';
import { DELETE as undoPurchase } from '@/app/api/credit-cards/[id]/purchase/[expenseId]/settle/route';
import { GET as getSettled } from '@/app/api/credit-cards/[id]/settled-installments/route';
import { GET as getStatementImports } from '@/app/api/credit-cards/[id]/statement-imports/route';

const notFoundError = () => {
  const error = new Error('Tarjeta no encontrada') as Error & { code?: string };
  error.code = 'P2025';
  return error;
};

const foreignCardWallet = {
  id: RESOURCE_ID,
  user_id: USER_A,
  house_id: null,
  type: 'CREDIT_CARD',
  name: 'SECRET_CARD_A',
};

describe('isolation: credit cards', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getOwnerContext.mockResolvedValue(contextUserB);
    getCreditCardByOwner.mockImplementation(
      async (_id: number, filter: { user_id: number | null }) => {
        if (filter.user_id === USER_B) throw notFoundError();
        return { id: RESOURCE_ID, name: 'SECRET_CARD_A' };
      },
    );
    updateCreditCardForOwner.mockImplementation(
      async (_id: number, _data: unknown, filter: { user_id: number | null }) => {
        if (filter.user_id === USER_B) throw notFoundError();
        return { id: RESOURCE_ID, name: 'SECRET_CARD_A' };
      },
    );
    deleteCreditCardForOwner.mockImplementation(
      async (_id: number, filter: { user_id: number | null }) => {
        if (filter.user_id === USER_B) throw notFoundError();
      },
    );
    listCreditCardPaymentsByOwner.mockImplementation(
      async (_id: number, filter: { user_id: number | null }) => {
        if (filter.user_id === USER_B) throw notFoundError();
        return [{ id: 1, amount: 999, note: 'SECRET_PAYMENT_A' }];
      },
    );
    findFirstWallet.mockImplementation(async (args?: { where?: Record<string, unknown> }) => {
      const where = args?.where ?? {};
      // statement-imports adds type: { in: [...] } — still requires owner fields
      const hasUser = Object.prototype.hasOwnProperty.call(where, 'user_id');
      const hasHouse = Object.prototype.hasOwnProperty.call(where, 'house_id');
      if (!hasUser || !hasHouse) return foreignCardWallet;
      if (
        where.id === foreignCardWallet.id &&
        where.user_id === foreignCardWallet.user_id &&
        where.house_id === foreignCardWallet.house_id
      ) {
        return { id: foreignCardWallet.id };
      }
      return null;
    });
    findManyImports.mockResolvedValue([]);
  });

  it('GET /api/credit-cards/[id] → 404 for User A card under User B context', async () => {
    const response = await GET(
      requestFor(`/api/credit-cards/${RESOURCE_ID}`) as Parameters<typeof GET>[0],
      { params: paramsOf(RESOURCE_ID) },
    );

    expect(response.status).toBe(404);
    expect(getCreditCardByOwner).toHaveBeenCalledWith(RESOURCE_ID, ownerFilterB);
    const body = await response.json();
    expect(JSON.stringify(body)).not.toContain('SECRET_CARD_A');
  });

  it('PATCH /api/credit-cards/[id] → 404 for User A card', async () => {
    const response = await PATCH(
      requestFor(`/api/credit-cards/${RESOURCE_ID}`, {
        method: 'PATCH',
        body: { name: 'hack' },
      }) as Parameters<typeof PATCH>[0],
      { params: paramsOf(RESOURCE_ID) },
    );

    expect(response.status).toBe(404);
  });

  it('DELETE /api/credit-cards/[id] → 404 for User A card under User B context', async () => {
    const response = await DELETE(
      requestFor(`/api/credit-cards/${RESOURCE_ID}`, {
        method: 'DELETE',
      }) as Parameters<typeof DELETE>[0],
      { params: paramsOf(RESOURCE_ID) },
    );

    expect(response.status).toBe(404);
    expect(deleteCreditCardForOwner).toHaveBeenCalledWith(
      RESOURCE_ID,
      ownerFilterB,
    );
    const body = await response.json();
    expect(JSON.stringify(body)).not.toContain('SECRET_CARD_A');
  });

  it('DELETE → 403 when house context is forbidden', async () => {
    getOwnerContext.mockResolvedValue(forbiddenHouseContext);

    const response = await DELETE(
      requestFor(`/api/credit-cards/${RESOURCE_ID}`, {
        method: 'DELETE',
        ownerType: 'house',
        ownerId: HOUSE_A,
      }) as Parameters<typeof DELETE>[0],
      { params: paramsOf(RESOURCE_ID) },
    );

    expect(response.status).toBe(403);
    expect(deleteCreditCardForOwner).not.toHaveBeenCalled();
  });

  it('GET → 403 when house context is forbidden', async () => {
    getOwnerContext.mockResolvedValue(forbiddenHouseContext);

    const response = await GET(
      requestFor(`/api/credit-cards/${RESOURCE_ID}`, {
        ownerType: 'house',
        ownerId: HOUSE_A,
      }) as Parameters<typeof GET>[0],
      { params: paramsOf(RESOURCE_ID) },
    );

    expect(response.status).toBe(403);
  });

  it('GET /api/credit-cards/[id]/payments → 404 when card not owned', async () => {
    const response = await getPayments(
      requestFor(`/api/credit-cards/${RESOURCE_ID}/payments`) as Parameters<
        typeof getPayments
      >[0],
      { params: paramsOf(RESOURCE_ID) },
    );

    expect(response.status).toBe(404);
    expect(listCreditCardPaymentsByOwner).toHaveBeenCalledWith(
      RESOURCE_ID,
      ownerFilterB,
    );
  });

  it('GET /api/credit-cards/[id]/statement-imports → 404 when card not owned', async () => {
    const response = await getStatementImports(
      requestFor(
        `/api/credit-cards/${RESOURCE_ID}/statement-imports`,
      ) as Parameters<typeof getStatementImports>[0],
      { params: paramsOf(RESOURCE_ID) },
    );

    expect(response.status).toBe(404);
    expect(findManyImports).not.toHaveBeenCalled();
  });

  it('undo of a settled purchase or plan → 404 for User A, and writes nothing', async () => {
    const id = String(RESOURCE_ID);
    findFirstOwned.mockResolvedValue(null);
    const request = () => requestFor(`/api/credit-cards/${id}/settle`, { method: 'DELETE' }) as never;
    const responses = [
      await undoPurchase(request(), { params: Promise.resolve({ id, expenseId: id }) }),
      await undoPlan(request(), { params: Promise.resolve({ id, planId: id }) }),
    ];

    expect(responses.map((response) => response.status)).toEqual([404, 404]);
    for (const [args] of findFirstOwned.mock.calls) {
      expect(args.where).toMatchObject(ownerFilterB);
    }
    expect(writeOwned).not.toHaveBeenCalled();
  });

  it('GET /api/credit-cards/[id]/settled-installments only reads the owner', async () => {
    findManyOwned.mockResolvedValue([]);
    const response = await getSettled(
      requestFor(`/api/credit-cards/${RESOURCE_ID}/settled-installments`) as never,
      { params: paramsOf(RESOURCE_ID) },
    );

    expect(response.status).toBe(200);
    expect(findManyOwned).toHaveBeenCalledTimes(2);
    for (const [args] of findManyOwned.mock.calls) {
      expect(args.where).toMatchObject(ownerFilterB);
    }
  });
});

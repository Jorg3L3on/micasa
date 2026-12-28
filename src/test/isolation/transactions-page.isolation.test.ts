import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  HOUSE_A,
  contextUserB,
  forbiddenHouseContext,
  ownerFilterB,
  requestFor,
} from '@/test/isolation/helpers';

const { getOwnerContext, listTransactionsPage, loadTransactionsFirstPage } = vi.hoisted(() => ({
  getOwnerContext: vi.fn(),
  listTransactionsPage: vi.fn(),
  loadTransactionsFirstPage: vi.fn(),
}));

vi.mock('@/lib/server/get-owner-context', () => ({ getOwnerContext }));
vi.mock('@/lib/finance/transactions-page.service', () => ({
  listTransactionsPage,
  loadTransactionsFirstPage,
}));

import { GET } from '@/app/api/transactions/page/route';

const get = (request: Request) => GET(request as Parameters<typeof GET>[0]);

describe('isolation: GET /api/transactions/page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getOwnerContext.mockResolvedValue(contextUserB);
    listTransactionsPage.mockResolvedValue({ rows: [], total: 0 });
    loadTransactionsFirstPage.mockResolvedValue({ rows: [], total: 0, categories: [], paymentMethods: [] });
  });

  it('returns 403 and reads nothing for a house the caller is not in', async () => {
    getOwnerContext.mockResolvedValue(forbiddenHouseContext);
    const response = await get(
      requestFor('/api/transactions/page', { ownerType: 'house', ownerId: HOUSE_A }),
    );
    expect(response.status).toBe(403);
    expect(listTransactionsPage).not.toHaveBeenCalled();
    expect(loadTransactionsFirstPage).not.toHaveBeenCalled();
  });

  it('queries with the owner of the session, never one from the query string', async () => {
    const extra = { user_id: '1', house_id: String(HOUSE_A), q: 'a' };
    expect((await get(requestFor('/api/transactions/page', { searchParams: extra }))).status).toBe(200);
    expect(listTransactionsPage).toHaveBeenCalledWith(ownerFilterB, { q: 'a', dir: 'asc', offset: 0 });

    await get(requestFor('/api/transactions/page', { searchParams: { options: '1' } }));
    expect(loadTransactionsFirstPage.mock.calls[0]![0]).toEqual(ownerFilterB);
  });

  it('rejects a bad query with 400', async () => {
    const response = await get(
      requestFor('/api/transactions/page', { searchParams: { sort: 'user_id' } }),
    );
    expect(response.status).toBe(400);
    expect(listTransactionsPage).not.toHaveBeenCalled();
  });

  it('reports a database failure as an error, not as an empty history', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    listTransactionsPage.mockRejectedValue(new Error('connection lost'));
    expect((await get(requestFor('/api/transactions/page'))).status).toBe(500);
  });
});

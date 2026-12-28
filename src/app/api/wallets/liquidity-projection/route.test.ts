import { beforeEach, describe, expect, it, vi } from 'vitest';

const { getOwnerContext, getLiquidityProjection, getLiquidityPanel } = vi.hoisted(() => ({
  getOwnerContext: vi.fn(),
  getLiquidityProjection: vi.fn(),
  getLiquidityPanel: vi.fn(),
}));

vi.mock('@/lib/server/get-owner-context', () => ({ getOwnerContext }));
vi.mock('@/lib/finance/liquidity-projection.service', () => ({
  getLiquidityProjection,
  getLiquidityPanel,
}));
vi.mock('@/lib/prisma', () => ({ default: {} }));

import { GET } from './route';

const ownerFilter = { user_id: null, house_id: 1 };
const projection = {
  as_of: '2026-12-24',
  until: '2027-12-31',
  milestones: [],
  monthly_series: [],
  summary: { funding_total: 0 },
};
const panel = { as_of: '2026-12-24', monthly_series: [], debt_source: {} };

const get = (query = '') => {
  const url = new URL(`http://test/api/wallets/liquidity-projection${query}`);
  return GET(Object.assign(new Request(url), { nextUrl: url }) as never);
};

beforeEach(() => {
  vi.clearAllMocks();
  getOwnerContext.mockResolvedValue({
    userId: 1,
    ownerType: 'house',
    ownerId: 1,
    ownerFilter,
    role: 'OWNER',
  });
  getLiquidityProjection.mockResolvedValue(projection);
  getLiquidityPanel.mockResolvedValue({ projection, panel });
});

describe('GET /api/wallets/liquidity-projection', () => {
  it.each(['', '?view=', '?view=full'])('answers the full projection for "%s"', async (query) => {
    expect(await (await get(query)).json()).toEqual(projection);
    expect(getLiquidityPanel).not.toHaveBeenCalled();
  });

  it('answers the slim view only when asked, computed once and for the same owner', async () => {
    expect(await (await get('?view=panel')).json()).toEqual(panel);
    expect(getLiquidityPanel).toHaveBeenCalledTimes(1);
    expect(getLiquidityPanel).toHaveBeenCalledWith(expect.objectContaining({ ownerFilter }));
    expect(getLiquidityProjection).not.toHaveBeenCalled();
  });

  it('keeps the CSV export on the full projection', async () => {
    const res = await get('?view=panel&format=csv');
    expect(res.headers.get('content-type')).toContain('text/csv');
    expect(getLiquidityPanel).not.toHaveBeenCalled();
  });
});

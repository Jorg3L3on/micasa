import { beforeEach, describe, expect, it, vi } from 'vitest';

const { getOwnerContext, houseMember } = vi.hoisted(() => ({
  getOwnerContext: vi.fn(),
  houseMember: { findMany: vi.fn(), deleteMany: vi.fn() },
}));

vi.mock('@/lib/server/get-owner-context', () => ({ getOwnerContext }));
vi.mock('@/lib/prisma', () => ({ default: { houseMember } }));

import { DELETE } from './route';

const HOUSE_ID = 3;
const remove = (userId: string) =>
  DELETE(new Request(`http://test/api/house-users/${userId}`) as never, {
    params: Promise.resolve({ userId }),
  });

beforeEach(() => {
  vi.clearAllMocks();
  getOwnerContext.mockResolvedValue({
    userId: 1,
    ownerType: 'house',
    ownerId: HOUSE_ID,
    ownerFilter: { user_id: null, house_id: HOUSE_ID },
    role: 'owner',
  });
  houseMember.findMany.mockResolvedValue([{ user_id: 1 }]);
  houseMember.deleteMany.mockResolvedValue({ count: 1 });
});

describe('DELETE /api/house-users/[userId]', () => {
  it('refuses to remove the only owner', async () => {
    const res = await remove('1');
    expect(res.status).toBe(409);
    expect((await res.json()).error).toContain('al menos un dueño');
    expect(houseMember.deleteMany).not.toHaveBeenCalled();
  });

  it('removes a member', async () => {
    const res = await remove('2');
    expect(res.status).toBe(200);
    expect(houseMember.deleteMany).toHaveBeenCalledWith({ where: { house_id: HOUSE_ID, user_id: 2 } });
  });

  it('removes an owner when another one stays', async () => {
    houseMember.findMany.mockResolvedValue([{ user_id: 1 }, { user_id: 2 }]);
    expect((await remove('1')).status).toBe(200);
    expect(houseMember.deleteMany).toHaveBeenCalledOnce();
  });

  it('answers in Spanish when a member who is not the owner tries', async () => {
    getOwnerContext.mockResolvedValue({
      userId: 2,
      ownerType: 'house',
      ownerId: HOUSE_ID,
      ownerFilter: { user_id: null, house_id: HOUSE_ID },
      role: 'member',
    });
    const res = await remove('1');
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe('Solo el dueño puede quitar miembros');
    expect(houseMember.deleteMany).not.toHaveBeenCalled();
  });
});

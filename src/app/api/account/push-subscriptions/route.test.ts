import { beforeEach, describe, expect, it, vi } from 'vitest';

const { authMock, upsert, findMany, deleteMany } = vi.hoisted(() => ({
  authMock: vi.fn(),
  upsert: vi.fn(),
  findMany: vi.fn(),
  deleteMany: vi.fn(),
}));

vi.mock('@/lib/auth', () => ({ auth: authMock }));
vi.mock('@/lib/prisma', () => ({
  default: { pushSubscription: { upsert, findMany, deleteMany } },
}));

import { DELETE, GET, POST } from './route';

const ENDPOINT = 'https://push.example.com/send/abc';
const body = { endpoint: ENDPOINT, keys: { p256dh: 'p', auth: 'a' } };

const req = (method: string, payload?: unknown) =>
  new Request('http://localhost/api/account/push-subscriptions', {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: payload === undefined ? undefined : JSON.stringify(payload),
  }) as Parameters<typeof POST>[0];

beforeEach(() => {
  vi.clearAllMocks();
  authMock.mockResolvedValue({ user: { id: '7' } });
});

describe('push-subscriptions route', () => {
  it('rejects anonymous callers', async () => {
    authMock.mockResolvedValue(null);
    expect((await GET()).status).toBe(401);
    expect((await POST(req('POST', body))).status).toBe(401);
    expect((await DELETE(req('DELETE', { endpoint: ENDPOINT }))).status).toBe(401);
  });

  it('saves a subscription for the session user', async () => {
    upsert.mockResolvedValue({ id: 3, endpoint: ENDPOINT });
    const res = await POST(req('POST', body));
    expect(res.status).toBe(201);
    const arg = upsert.mock.calls[0][0];
    expect(arg.where).toEqual({ endpoint: ENDPOINT });
    expect(arg.create.user_id).toBe(7);
    expect(arg.update.user_id).toBe(7);
    expect(arg.create.p256dh).toBe('p');
  });

  it('rejects an invalid body', async () => {
    const res = await POST(req('POST', { endpoint: 'nope', keys: {} }));
    expect(res.status).toBe(400);
    expect(upsert).not.toHaveBeenCalled();
  });

  it('lists only the user\'s own subscriptions, without keys', async () => {
    findMany.mockResolvedValue([
      { id: 1, endpoint: ENDPOINT, user_agent: null, created_at: new Date('2026-12-01T00:00:00Z') },
    ]);
    const res = await GET();
    expect(findMany.mock.calls[0][0].where).toEqual({ user_id: 7 });
    const json = await res.json();
    expect(json[0]).not.toHaveProperty('p256dh');
    expect(json[0]).not.toHaveProperty('auth');
  });

  it('deletes only the user\'s own subscription', async () => {
    deleteMany.mockResolvedValue({ count: 1 });
    const res = await DELETE(req('DELETE', { endpoint: ENDPOINT }));
    expect(res.status).toBe(200);
    expect(deleteMany).toHaveBeenCalledWith({ where: { user_id: 7, endpoint: ENDPOINT } });
  });

  it('answers 404 when the endpoint belongs to another user', async () => {
    deleteMany.mockResolvedValue({ count: 0 });
    const res = await DELETE(req('DELETE', { endpoint: ENDPOINT }));
    expect(res.status).toBe(404);
  });
});

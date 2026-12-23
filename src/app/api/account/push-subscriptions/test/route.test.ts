import { beforeEach, describe, expect, it, vi } from 'vitest';

const { authMock, findFirst, sendNotification } = vi.hoisted(() => ({
  authMock: vi.fn(),
  findFirst: vi.fn(),
  sendNotification: vi.fn(),
}));

vi.mock('@/lib/auth', () => ({ auth: authMock }));
vi.mock('@/lib/prisma', () => ({ default: { pushSubscription: { findFirst } } }));
vi.mock('web-push', () => ({
  default: { setVapidDetails: vi.fn(), sendNotification },
}));

import { POST } from './route';

const ENDPOINT = 'https://push.example.com/send/abc';
const req = (payload: unknown) =>
  new Request('http://localhost/api/account/push-subscriptions/test', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  }) as Parameters<typeof POST>[0];

beforeEach(() => {
  vi.clearAllMocks();
  process.env.VAPID_PUBLIC_KEY = 'pub';
  process.env.VAPID_PRIVATE_KEY = 'priv';
  authMock.mockResolvedValue({ user: { id: '7' } });
});

describe('test push route', () => {
  it('rejects anonymous callers', async () => {
    authMock.mockResolvedValue(null);
    expect((await POST(req({ endpoint: ENDPOINT }))).status).toBe(401);
  });

  it('sends the notice to the user\'s own device', async () => {
    findFirst.mockResolvedValue({ endpoint: ENDPOINT, p256dh: 'p', auth: 'a' });
    const res = await POST(req({ endpoint: ENDPOINT }));
    expect(res.status).toBe(200);
    expect(findFirst.mock.calls[0][0].where).toEqual({
      user_id: 7,
      endpoint: ENDPOINT,
    });
    expect(sendNotification).toHaveBeenCalledOnce();
  });

  it('404s for a device that is not the user\'s', async () => {
    findFirst.mockResolvedValue(null);
    expect((await POST(req({ endpoint: ENDPOINT }))).status).toBe(404);
    expect(sendNotification).not.toHaveBeenCalled();
  });
});

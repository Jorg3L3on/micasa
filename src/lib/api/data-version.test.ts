/** @vitest-environment jsdom */

import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';

const house = { type: 'house' as const, id: 1 };
const user = { type: 'user' as const, id: 1 };

/** A server whose answers the test releases by hand. */
type Pending = { url: string; method: string; answer: (body: unknown, status?: number) => void; fail: () => void };
let pending: Pending[] = [];

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

const load = async () => {
  vi.resetModules();
  const version = await import('./data-version');
  const client = await import('./client-fetch');
  return { ...version, ...client };
};

const flush = async () => {
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
};

beforeEach(() => {
  pending = [];
  document.cookie = 'micasa_data_version=; Max-Age=0; Path=/';
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-10T18:00:00Z'));
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) =>
    new Promise<Response>((resolve, reject) => {
      pending.push({
        url: url.replace(window.location.origin, ''),
        method: init?.method ?? 'GET',
        answer: (body, status) => resolve(json(body, status)),
        fail: () => reject(new TypeError('Failed to fetch')),
      });
    }),
  );
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const readWallets = (m: Awaited<ReturnType<typeof load>>, context: typeof house | typeof user = house, reuse = true) =>
  m.clientReadFromApi<{ amount: number }[]>('/api/wallets', context, { reuse });

describe('clientReadFromApi', () => {
  it('answers a revisit from memory for 30 s and not after', async () => {
    const m = await load();
    const first = readWallets(m);
    pending[0].answer([{ amount: 10 }]);
    expect(await first).toEqual([{ amount: 10 }]);

    vi.setSystemTime(Date.now() + 29_000);
    expect(await readWallets(m)).toEqual([{ amount: 10 }]);
    expect(pending).toHaveLength(1);

    vi.setSystemTime(Date.now() + 1_000);
    void readWallets(m);
    expect(pending).toHaveLength(2);
  });

  it('gives each caller its own copy, so sorting one list does not change another', async () => {
    const m = await load();
    const a = readWallets(m);
    const b = readWallets(m);
    expect(pending).toHaveLength(1);
    pending[0].answer([{ amount: 1 }, { amount: 2 }]);
    (await a).reverse();
    (await a)[0].amount = 99;
    expect(await b).toEqual([{ amount: 1 }, { amount: 2 }]);
    expect(await readWallets(m)).toEqual([{ amount: 1 }, { amount: 2 }]);
  });

  it('never mixes owners', async () => {
    const m = await load();
    void readWallets(m, house);
    void readWallets(m, user);
    void m.clientReadFromApi('/api/wallets', undefined, { reuse: true });
    expect(pending.map((p) => p.url)).toEqual([
      '/api/wallets?ownerType=house&ownerId=1',
      '/api/wallets?ownerType=user&ownerId=1',
      '/api/wallets',
    ]);
  });

  it('asks again without reuse and keeps the newer answer for the next visit', async () => {
    const m = await load();
    const first = readWallets(m);
    pending[0].answer([{ amount: 10 }]);
    await first;
    const refreshed = readWallets(m, house, false);
    expect(pending).toHaveLength(2);
    pending[1].answer([{ amount: 20 }]);
    await refreshed;
    expect(await readWallets(m)).toEqual([{ amount: 20 }]);
    expect(pending).toHaveLength(2);
  });

  it('does not keep failures', async () => {
    const m = await load();
    const first = readWallets(m);
    pending[0].answer({ error: 'x' }, 500);
    await expect(first).rejects.toThrow('x');
    const second = readWallets(m);
    expect(pending).toHaveLength(2);
    pending[1].fail();
    await expect(second).rejects.toThrow();
    void readWallets(m);
    expect(pending).toHaveLength(3);
  });

  it('does not reuse yesterday after midnight in Mexico City', async () => {
    const m = await load();
    vi.setSystemTime(new Date('2026-12-11T05:59:50Z')); // 23:59:50 on Dec 10
    const first = readWallets(m);
    pending[0].answer([]);
    await first;
    vi.setSystemTime(new Date('2026-12-11T06:00:05Z')); // 00:00:05 on Dec 11
    void readWallets(m);
    expect(pending).toHaveLength(2);
  });

  it('does not reuse after the user came back or asked for fresh data', async () => {
    const m = await load();
    const first = readWallets(m);
    pending[0].answer([]);
    await first;
    vi.setSystemTime(Date.now() + 1);
    m.expireClientData();
    void readWallets(m);
    expect(pending).toHaveLength(2);
  });
});

describe('writes', () => {
  const write = (m: Awaited<ReturnType<typeof load>>) =>
    m.clientFetchFromApi('/api/expenses', { method: 'POST', body: '{}' }, house);

  it.each([
    ['clientFetchFromApi', (m: Awaited<ReturnType<typeof load>>) => write(m)],
    ['clientFetchMultipartJson', (m: Awaited<ReturnType<typeof load>>) => m.clientFetchMultipartJson('/api/x', new FormData(), house)],
    ['trackWrite around a raw fetch', (m: Awaited<ReturnType<typeof load>>) => m.trackWrite(() => fetch('/api/y', { method: 'POST' }))],
  ])('%s: nothing read before or during it is reused', async (_name, run) => {
    const m = await load();
    const before = readWallets(m);
    pending[0].answer([{ amount: 10 }]);
    await before;

    const writing = run(m);
    const during = readWallets(m);
    expect(pending).toHaveLength(3); // sending the write already dropped the old read
    pending[2].answer([{ amount: 10 }]);
    await during;
    pending[1].answer({ ok: true });
    await writing;

    void readWallets(m);
    expect(pending).toHaveLength(4);
  });

  it('asks again when a write overtakes a read that was on its way', async () => {
    const m = await load();
    const slow = readWallets(m);
    const writing = write(m);
    pending[1].answer({ ok: true });
    await writing;
    pending[0].answer([{ amount: 10 }]); // from before the write
    await flush();
    await vi.waitFor(() => expect(pending).toHaveLength(3));
    pending[2].answer([{ amount: 5 }]);
    expect(await slow).toEqual([{ amount: 5 }]);
    expect(await readWallets(m)).toEqual([{ amount: 5 }]);
    expect(pending).toHaveLength(3);
  });

  it('reuses nothing for a minute after a write that got no answer', async () => {
    const m = await load();
    const writing = write(m);
    pending[0].fail();
    await expect(writing).rejects.toThrow();

    const first = readWallets(m); // the server may still be saving
    pending[1].answer([{ amount: 10 }]);
    await first;
    void readWallets(m);
    expect(pending).toHaveLength(3);

    vi.setSystemTime(Date.now() + 60_000);
    const later = readWallets(m);
    pending[3].answer([{ amount: 5 }]);
    await later;
    expect(await readWallets(m)).toEqual([{ amount: 5 }]);
    expect(pending).toHaveLength(4);
  });

  it('a rejected write still drops what was read, but reads work normally after it', async () => {
    const m = await load();
    const before = m.getDataVersion();
    const writing = write(m);
    pending[0].answer({ error: 'Monto inválido' }, 400);
    await expect(writing).rejects.toThrow('Monto inválido');
    expect(m.getDataVersion()).not.toBe(before);
    const first = readWallets(m);
    pending[1].answer([]);
    await first;
    await readWallets(m);
    expect(pending).toHaveLength(2);
  });

  it('a write in another tab counts too, because the version is a cookie', async () => {
    const tabA = await load();
    const tabB = await load();
    const first = readWallets(tabA);
    pending[0].answer([]);
    await first;
    const writing = write(tabB);
    pending[1].answer({});
    await writing;
    void readWallets(tabA);
    expect(pending).toHaveLength(3);
  });

  it('plain GETs do not change the version', async () => {
    const m = await load();
    const read = m.clientFetchFromApi('/api/loans', undefined, house);
    pending[0].answer([]);
    await read;
    expect(m.getDataVersion()).toBe('');
  });
});

describe('caches that predate the data version', () => {
  it('the wallet list, movements, warm details and card snapshot stop at a write', async () => {
    const m = await load();
    const list = await import('@/lib/ui/wallet-list-cache');
    const movements = await import('@/lib/ui/wallet-recent-movements');
    const warm = await import('@/lib/ui/wallet-detail-prefetch');
    const card = await import('@/lib/ui/wallet-card-view-transition');

    list.setWalletListCache('house:1', [{ id: 6 }] as never);
    const key = movements.recentMovementsKey(house, 6, 10);
    warm.prefetchWalletDetailApis(6, false, house);
    pending[0].answer({ id: 6, amount: 10 });
    pending[1].answer({ movements: [] });
    await flush();
    card.stashWalletCardVtSnapshot({ id: 6, name: 'x', typeLabel: 'x', amount: 10, isCredit: false, providerIconKey: null });
    expect(list.getWalletListCache('house:1')).toHaveLength(1);
    expect(card.getCachedWalletCardVtSnapshot(6)?.amount).toBe(10);

    m.bumpDataVersion();
    expect(list.getWalletListCache('house:1')).toBeNull();
    expect(movements.recentMovementsKey(house, 6, 10)).not.toBe(key);
    expect(await warm.takeWarmed(warm.walletDetailWarmKey(6, house))).toBeNull();
    expect(card.getCachedWalletCardVtSnapshot(6)).toBeNull();
  });
});

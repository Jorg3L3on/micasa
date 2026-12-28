/** @vitest-environment jsdom */

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  TransactionsFirstPage,
  TransactionsLoad,
  TransactionsPageRow,
} from '@/types/transactions-page';

const mocks = vi.hoisted(() => ({
  fetch: vi.fn(),
  toolbar: { current: null as null | { search: { onChange: (value: string) => void } } },
  refresh: { current: async () => {} },
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/lib/api/client-fetch', () => ({
  clientFetchFromApi: (url: string) => mocks.fetch(url),
}));
vi.mock('@/context/toolbar-actions-context', () => ({
  ToolbarFiltersPortal: () => null,
  useRegisterToolbarActions: (actions: never) => {
    mocks.toolbar.current = actions;
  },
  useToolbarFiltersSelectOpenChange: () => () => {},
}));
vi.mock('@/components/quick-capture/QuickCaptureHost', () => ({
  useOptionalQuickCapture: () => null,
}));
vi.mock('@/components/motion/mobile-pull-to-refresh', () => ({
  MobilePullToRefresh: ({ onRefresh, children }: { onRefresh: () => Promise<void>; children: React.ReactNode }) => {
    mocks.refresh.current = onRefresh;
    return children;
  },
}));

import TransactionsDataTable from '@/components/TransactionsDataTable';

const rows = (from: number, count: number, prefix = 'Mov'): TransactionsPageRow[] =>
  Array.from({ length: count }, (_, i) => ({
    id: from + i,
    date: '2026-01-15',
    description: `${prefix} ${from + i}`,
    amount: 10,
    category: 'Comida',
    categoryIcon: null,
    paymentMethod: 'Efectivo',
    type: 'expense',
    movesWallet: true,
    transferId: null,
  }));

const first = (total: number, prefix?: string, sent = 50): TransactionsFirstPage => ({
  rows: rows(0, Math.min(total, sent), prefix),
  total,
  categories: [{ name: 'Comida', icon: null }],
  paymentMethods: ['Efectivo'],
});
const loadOf = (page: TransactionsFirstPage | null, ownerQuery = 'ownerType=house&ownerId=1'): TransactionsLoad => ({
  ownerQuery,
  filterQuery: 'year=2026',
  first: page,
});

/** Every request waits until the test answers it. */
let pending: { url: string; resolve: (value: unknown) => void; reject: (error: Error) => void }[] = [];
const settle = (match: string, action: (request: (typeof pending)[number]) => void) =>
  act(async () => {
    const request = pending.find((p) => p.url.includes(match));
    if (!request) throw new Error(`No request for ${match}: ${pending.map((p) => p.url).join()}`);
    pending = pending.filter((p) => p !== request);
    action(request);
  });
const next = () => fireEvent.click(screen.getByLabelText('Página siguiente'));
const type = async (value: string, wait = 300) => {
  await act(async () => mocks.toolbar.current!.search.onChange(value));
  await act(async () => vi.advanceTimersByTime(wait));
};
const label = () => screen.queryByText(/^Página/)?.textContent;

describe('TransactionsDataTable', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    pending = [];
    mocks.fetch.mockReset().mockImplementation(
      (url: string) => new Promise((resolve, reject) => pending.push({ url, resolve, reject })),
    );
    vi.stubGlobal('matchMedia', () => ({
      matches: true,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('works in memory, with no request, when the first answer holds every row', async () => {
    render(<TransactionsDataTable load={loadOf(first(35))} />);
    expect(label()).toBe('Página 1 de 4 (35 filas)');
    next();
    expect(screen.getByText('Mov 10')).toBeTruthy();
    await type('mov 3', 0);
    expect(label()).toBeUndefined();
    expect(screen.getByText('Mov 34')).toBeTruthy();
    await type('zzz', 0);
    expect(screen.getByText('No se encontraron movimientos con los filtros seleccionados.')).toBeTruthy();
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it('pages and searches a whole 400-row history with no request', async () => {
    render(<TransactionsDataTable load={loadOf(first(400, 'Mov', 500))} />);
    expect(label()).toBe('Página 1 de 40 (400 filas)');
    for (let i = 0; i < 39; i += 1) next();
    expect(screen.getByText('Mov 399')).toBeTruthy();
    await type('MOV 39', 0);
    expect(label()).toBe('Página 1 de 2 (11 filas)');
    expect(screen.getByText('Mov 39')).toBeTruthy();
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it('keeps an active search when the history grows past the limit and shrinks back', async () => {
    const view = render(<TransactionsDataTable load={loadOf(first(500, 'Mov', 500))} />);
    await type('mov 499');
    expect(screen.getByText('Mov 499')).toBeTruthy();
    expect(mocks.fetch).not.toHaveBeenCalled();

    // 501 rows: only the first chunk arrives, so the search goes to the server.
    view.rerender(<TransactionsDataTable load={loadOf(first(501, 'Mov'))} />);
    expect(screen.getByText('Cargando movimientos…')).toBeTruthy();
    expect(screen.queryByText('Mov 0')).toBeNull();
    await settle('q=mov+499', (r) => r.resolve({ rows: rows(499, 1), total: 1 }));
    expect(screen.getByText('Mov 499')).toBeTruthy();

    view.rerender(<TransactionsDataTable load={loadOf(first(500, 'Mov', 500))} />);
    expect(screen.getByText('Mov 499')).toBeTruthy();
    await type('', 0);
    expect(label()).toBe('Página 1 de 50 (500 filas)');
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
  });

  it('pages through loaded rows instantly and prefetches the next chunk once', async () => {
    render(<TransactionsDataTable load={loadOf(first(120))} />);
    expect(label()).toBe('Página 1 de 12 (120 filas)');
    next();
    expect(mocks.fetch).not.toHaveBeenCalled();
    next();
    expect(screen.getByText('Mov 20')).toBeTruthy();
    expect(mocks.fetch.mock.calls).toEqual([
      ['/api/transactions/page?ownerType=house&ownerId=1&year=2026&offset=50'],
    ]);
    next();
    next();
    next(); // page 6 lives in the chunk that is still on its way
    expect(label()).toBe('Página 5 de 12 (120 filas)');
    expect(screen.getByText('Mov 40')).toBeTruthy();
    next(); // a quick second tap counts too
    await settle('offset=50', (r) => r.resolve({ rows: rows(50, 50), total: 120 }));
    expect(label()).toBe('Página 7 de 12 (120 filas)');
    expect(screen.getByText('Mov 60')).toBeTruthy();
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
  });

  it('debounces the search, keeps rows while loading and ignores a late older answer', async () => {
    render(<TransactionsDataTable load={loadOf(first(120))} />);
    await type('ub', 100);
    await type('uber');
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
    await type('uber 9');
    expect(mocks.fetch).toHaveBeenCalledTimes(2);
    expect(screen.getByText('Mov 0')).toBeTruthy();
    await settle('q=uber+9', (r) => r.resolve({ rows: rows(900, 2, 'Nueve'), total: 2 }));
    await settle('q=uber', (r) => r.resolve({ rows: rows(700, 5, 'Viejo'), total: 5 }));
    expect(screen.getByText('Nueve 900')).toBeTruthy();
    expect(screen.queryByText('Viejo 700')).toBeNull();
    await type('', 0);
    expect(label()).toBe('Página 1 de 12 (120 filas)');
    expect(mocks.fetch).toHaveBeenCalledTimes(2);
  });

  it('goes back to page 1 when a filter is applied and then cleared', async () => {
    render(<TransactionsDataTable load={loadOf(first(120))} />);
    next();
    await type('uber');
    await settle('q=uber', (r) => r.resolve({ rows: rows(700, 5, 'Uber'), total: 5 }));
    await type('', 0);
    expect(label()).toBe('Página 1 de 12 (120 filas)');
  });

  it('shows an error with retry when a page fails, never an empty history', async () => {
    render(<TransactionsDataTable load={loadOf(first(120))} />);
    await type('uber');
    await settle('q=uber', (r) => r.reject(new Error('offline')));
    expect(screen.getByText('No se pudieron cargar los movimientos.')).toBeTruthy();
    expect(screen.queryByText(/No se encontraron|No hay movimientos/)).toBeNull();
    await act(async () => fireEvent.click(screen.getByText('Reintentar')));
    await settle('q=uber', (r) => r.resolve({ rows: rows(700, 1, 'Uber'), total: 1 }));
    expect(screen.getByText('Uber 700')).toBeTruthy();
  });

  it('shows the error when the server render failed, and recovers with retry', async () => {
    render(<TransactionsDataTable load={loadOf(null)} />);
    expect(screen.getByText('No se pudieron cargar los movimientos.')).toBeTruthy();
    expect(screen.queryByText('No hay movimientos registrados.')).toBeNull();
    expect(mocks.fetch).not.toHaveBeenCalled();
    await act(async () => fireEvent.click(screen.getByText('Reintentar')));
    await settle('options=1', (r) => r.resolve(first(0)));
    expect(screen.getByText('No hay movimientos registrados.')).toBeTruthy();
  });

  it('starts over with fresh rows after a server refresh and drops answers from before it', async () => {
    const view = render(<TransactionsDataTable load={loadOf(first(120))} />);
    next();
    next();
    view.rerender(<TransactionsDataTable load={loadOf(first(121, 'Nuevo'))} />);
    expect(label()).toBe('Página 1 de 13 (121 filas)');
    expect(screen.getByText('Nuevo 0')).toBeTruthy();
    await settle('offset=50', (r) => r.resolve({ rows: rows(50, 50, 'Viejo'), total: 120 }));
    for (let i = 0; i < 5; i += 1) next();
    expect(screen.queryByText('Viejo 50')).toBeNull();
    await settle('offset=50', (r) => r.resolve({ rows: rows(50, 50, 'Nuevo'), total: 121 }));
    expect(screen.getByText('Nuevo 50')).toBeTruthy();
  });

  it('never shows rows of the previous owner while the new owner loads', async () => {
    const view = render(<TransactionsDataTable load={loadOf(first(120, 'Casa'))} />);
    await type('a');
    await settle('q=a', (r) => r.resolve({ rows: rows(0, 50, 'Casa'), total: 80 }));
    view.rerender(<TransactionsDataTable load={loadOf(first(90, 'Mio'), 'ownerType=user&ownerId=1')} />);
    expect(screen.queryByText(/^Casa/)).toBeNull();
    await settle('ownerType=user', (r) => r.resolve({ rows: rows(0, 3, 'Mio'), total: 3 }));
    expect(screen.getByText('Mio 0')).toBeTruthy();
  });

  it('pull to refresh replaces the list, and reports a failure to the gesture', async () => {
    render(<TransactionsDataTable load={loadOf(first(120))} />);
    let done = mocks.refresh.current();
    await settle('options=1', (r) => r.resolve(first(121, 'Fresco')));
    await done;
    expect(label()).toBe('Página 1 de 13 (121 filas)');
    done = mocks.refresh.current();
    done.catch(() => {});
    await settle('options=1', (r) => r.reject(new Error('offline')));
    await expect(done).rejects.toThrow('offline');
    expect(screen.getByText('Fresco 0')).toBeTruthy();
  });

  it('steps back when the last page no longer exists', async () => {
    render(<TransactionsDataTable load={loadOf(first(60))} />);
    for (let i = 0; i < 5; i += 1) next();
    await settle('offset=50', (r) => r.resolve({ rows: [], total: 45 }));
    await settle('offset=0', (r) => r.resolve({ rows: rows(0, 45), total: 45 }));
    expect(label()).toBe('Página 5 de 5 (45 filas)');
  });
});

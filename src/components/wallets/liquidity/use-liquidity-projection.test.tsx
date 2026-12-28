/** @vitest-environment jsdom */

import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { fetchLiquidityPanel, financeContext } = vi.hoisted(() => ({
  fetchLiquidityPanel: vi.fn(),
  financeContext: { current: { type: 'house', id: 1 } as { type: 'user' | 'house'; id: number } },
}));

vi.mock('@/lib/api/liquidity', () => ({ fetchLiquidityPanel }));
vi.mock('@/context/finance-context', () => ({
  useFinanceContext: () => ({ context: financeContext.current }),
}));

import { useLiquidityProjection } from '@/components/wallets/liquidity/use-liquidity-projection';

const deferred = () => {
  let resolve!: (value: unknown) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

beforeEach(() => {
  fetchLiquidityPanel.mockReset();
  financeContext.current = { type: 'house', id: 1 };
});
afterEach(cleanup);

describe('useLiquidityProjection', () => {
  it('ignores an older answer that arrives after a newer one', async () => {
    const [old, fresh] = [deferred(), deferred()];
    fetchLiquidityPanel.mockReturnValueOnce(old.promise).mockReturnValueOnce(fresh.promise);
    const { result, rerender } = renderHook(() => useLiquidityProjection());
    financeContext.current = { type: 'user', id: 1 };
    rerender();
    expect(fetchLiquidityPanel).toHaveBeenCalledTimes(2);

    await act(async () => fresh.resolve({ as_of: 'fresh' }));
    await act(async () => old.resolve({ as_of: 'old' }));
    expect(result.current.data).toEqual({ as_of: 'fresh' });
    expect(result.current.loading).toBe(false);
  });

  it('ignores an older failure while the newer request is still loading', async () => {
    const [old, fresh] = [deferred(), deferred()];
    fetchLiquidityPanel.mockReturnValueOnce(old.promise).mockReturnValueOnce(fresh.promise);
    const { result } = renderHook(() => useLiquidityProjection());
    act(() => void result.current.reload());

    await act(async () => old.reject(new Error('Sin conexión')));
    expect(result.current).toMatchObject({ error: null, loading: true });
    await act(async () => fresh.resolve({ as_of: 'fresh' }));
    expect(result.current).toMatchObject({ data: { as_of: 'fresh' }, loading: false });
  });

  it('reports a failure instead of an empty panorama, and recovers on retry', async () => {
    fetchLiquidityPanel
      .mockRejectedValueOnce(new Error('Sin conexión'))
      .mockResolvedValueOnce({ as_of: 'fresh' });
    const { result } = renderHook(() => useLiquidityProjection());
    await waitFor(() => expect(result.current.error).toBe('Sin conexión'));
    expect(result.current.data).toBeNull();
    await act(() => result.current.reload());
    expect(result.current).toMatchObject({ data: { as_of: 'fresh' }, error: null });
  });
});

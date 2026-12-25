/** @vitest-environment jsdom */

import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

const owner = vi.hoisted(() => ({ current: { type: 'user', id: 1 } }));
vi.mock('@/context/finance-context', () => ({
  useFinanceContext: () => ({ context: owner.current }),
}));

import { useLiquidityProjection } from './use-liquidity-projection';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('drops a late answer for the owner that was open before', async () => {
  const answers = new Map<string, (body: unknown) => void>();
  vi.stubGlobal('fetch', (url: string) =>
    new Promise((resolve) => {
      const type = new URL(url, 'http://test').searchParams.get('ownerType') ?? '';
      answers.set(type, (body) => resolve(new Response(JSON.stringify(body))));
    }),
  );

  const view = renderHook(() => useLiquidityProjection());
  owner.current = { type: 'house', id: 1 };
  view.rerender();

  await act(async () => answers.get('house')?.({ of: 'house' }));
  await vi.waitFor(() => expect(view.result.current.data).toEqual({ of: 'house' }));
  await act(async () => answers.get('user')?.({ of: 'user' }));
  expect(view.result.current.data).toEqual({ of: 'house' });
  expect(view.result.current.loading).toBe(false);
});

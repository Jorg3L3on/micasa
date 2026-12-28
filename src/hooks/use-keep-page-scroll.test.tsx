// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useKeepPageScroll } from '@/hooks/use-keep-page-scroll';

const setScrollY = (value: number) =>
  Object.defineProperty(window, 'scrollY', { value, configurable: true });

describe('useKeepPageScroll', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/wallets');
    window.scrollTo = vi.fn();
    setScrollY(120);
  });
  afterEach(() => vi.restoreAllMocks());

  const open = () => renderHook(({ active }) => useKeepPageScroll(active), { initialProps: { active: true } });

  it('puts the page back when the sheet closes', () => {
    const { rerender } = open();
    setScrollY(640);
    rerender({ active: false });
    expect(window.scrollTo).toHaveBeenCalledWith({ top: 120, behavior: 'instant' });
  });

  it('does nothing when the page did not move', () => {
    const { rerender } = open();
    rerender({ active: false });
    expect(window.scrollTo).not.toHaveBeenCalled();
  });

  it('leaves another page alone', () => {
    const { rerender } = open();
    setScrollY(0);
    window.history.replaceState(null, '', '/transactions');
    rerender({ active: false });
    expect(window.scrollTo).not.toHaveBeenCalled();
  });
});

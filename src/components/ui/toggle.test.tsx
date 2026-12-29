/** @vitest-environment jsdom */

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Toggle } from '@/components/ui/toggle';

const isLit = () => screen.getByRole('switch').className.includes('bg-primary');

beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
  // jsdom here has no PointerEvent; without it `button` and `clientX` are lost.
  Object.assign(document.defaultView!, { PointerEvent: MouseEvent });
  HTMLElement.prototype.setPointerCapture = () => {};
  HTMLElement.prototype.releasePointerCapture = () => {};
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('Toggle', () => {
  it('turns on when dragged past the middle', () => {
    const onChange = vi.fn();
    render(<Toggle checked={false} onCheckedChange={onChange} aria-label="Pagado" />);
    const button = screen.getByRole('switch');
    fireEvent.pointerDown(button, { button: 0, clientX: 5 });
    fireEvent.pointerMove(button, { clientX: 25 });
    expect(isLit()).toBe(true);
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.pointerUp(button, { clientX: 25 });
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it('lights up and reports once on a tap', () => {
    const onChange = vi.fn();
    render(<Toggle checked={false} onCheckedChange={onChange} aria-label="Pagado" />);
    const button = screen.getByRole('switch');
    fireEvent.pointerDown(button, { button: 0, clientX: 5 });
    fireEvent.pointerUp(button, { clientX: 5 });
    fireEvent.click(button);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith(true);
    expect(isLit()).toBe(true);
  });

  it('follows a change that comes from the parent', () => {
    const view = render(<Toggle checked={false} onCheckedChange={() => {}} aria-label="Pagado" />);
    expect(isLit()).toBe(false);
    view.rerender(<Toggle checked onCheckedChange={() => {}} aria-label="Pagado" />);
    expect(isLit()).toBe(true);
    view.rerender(<Toggle checked={false} onCheckedChange={() => {}} aria-label="Pagado" />);
    expect(isLit()).toBe(false);
  });

  it('keeps the look of the finger when the parent changes mid-drag', () => {
    const view = render(<Toggle checked onCheckedChange={() => {}} aria-label="Pagado" />);
    fireEvent.pointerDown(screen.getByRole('switch'), { button: 0, clientX: 30 });
    view.rerender(<Toggle checked={false} onCheckedChange={() => {}} aria-label="Pagado" />);
    expect(isLit()).toBe(true);
  });
});

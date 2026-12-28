/** @vitest-environment jsdom */

import { act, cleanup, render } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AnimatedGridPattern } from '@/components/ui/animated-grid-pattern';
import { ShineBorder } from '@/components/ui/shine-border';

let resize: (width: number, height: number) => void;
let intersect: (ratio: number) => void;

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: ResizeObserverCallback) {
        resize = (width, height) =>
          act(() =>
            callback(
              [{ contentRect: { width, height } } as ResizeObserverEntry],
              this as unknown as ResizeObserver,
            ),
          );
      }
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      private targets: Element[] = [];
      constructor(callback: IntersectionObserverCallback) {
        intersect = (ratio) =>
          act(() =>
            callback(
              this.targets.map(
                (target) =>
                  ({
                    target,
                    isIntersecting: ratio >= 0.5,
                    intersectionRatio: ratio,
                  }) as IntersectionObserverEntry,
              ),
              this as unknown as IntersectionObserver,
            ),
          );
      }
      observe(target: Element) {
        this.targets.push(target);
      }
      unobserve() {}
      disconnect() {}
    },
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const squaresOf = (container: HTMLElement) => [
  ...container.querySelectorAll<SVGRectElement>('svg svg rect'),
];

describe('AnimatedGridPattern', () => {
  const grid = (props = {}) => (
    <AnimatedGridPattern width={22} height={22} numSquares={14} {...props} />
  );

  it('draws no squares on the server, so hydration always matches', () => {
    expect(renderToString(grid())).not.toContain('animate-grid-square-in');
  });

  it('keeps every square on the grid, inside the area, at a still opacity', () => {
    const { container } = render(grid());
    resize(477, 221);
    const squares = squaresOf(container);
    expect(squares).toHaveLength(14);
    for (const square of squares) {
      const x = Number(square.getAttribute('x')) - 1;
      const y = Number(square.getAttribute('y')) - 1;
      expect([x % 22, y % 22]).toEqual([0, 0]);
      expect(x).toBeLessThan(477);
      expect(y).toBeLessThan(221);
      expect(Number(square.style.opacity)).toBeGreaterThan(0);
      expect(Number(square.style.opacity)).toBeLessThanOrEqual(0.5);
    }
  });

  it('moves the same squares on resize instead of replaying the entrance', () => {
    const { container } = render(grid());
    resize(477, 221);
    const before = squaresOf(container);
    for (const [width, height] of [[816, 378], [0, 0]]) {
      resize(width, height);
      const after = squaresOf(container);
      expect(after).toHaveLength(14);
      expect(after.every((square, i) => square === before[i])).toBe(true);
    }
  });

  it('draws the squares at rest without an entrance', () => {
    const { container } = render(grid({ entrance: false }));
    resize(477, 221);
    for (const square of squaresOf(container)) {
      expect(square.getAttribute('class')).toBeNull();
      expect(square.style.animationDelay).toBe('');
    }
  });
});

describe('ShineBorder', () => {
  it('starts only once it is in view', () => {
    const { container } = render(<ShineBorder />);
    const border = container.firstElementChild!;
    expect(border.className).not.toContain('animate-shine');
    intersect(0.1);
    expect(border.className).not.toContain('animate-shine');
    intersect(0.8);
    expect(border.className).toContain('motion-safe:animate-shine');
  });
});

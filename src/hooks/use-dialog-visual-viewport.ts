import * as React from 'react';

/** Viewport height below this fraction of layout height → treat as software keyboard open. */
export const KEYBOARD_OPEN_HEIGHT_RATIO = 0.85;

export const VIEWPORT_PADDING_PX = 12;

export type DialogVisualViewportLayout = {
  top: string;
  right: string;
  bottom: string;
  left: string;
  maxHeight: string;
  margin: string;
  transform: string;
};

/**
 * Pins the dialog to the visual viewport rectangle and centers with margin:auto
 * (no transform — avoids fighting zoom-in animations on iOS).
 */
export function computeDialogVisualViewportLayout(
  layoutHeight: number,
  visibleHeight: number,
  offsetTop: number,
  layoutWidth: number,
  visibleWidth: number,
  offsetLeft: number,
): DialogVisualViewportLayout | null {
  const keyboardLikelyOpen =
    visibleHeight < layoutHeight * KEYBOARD_OPEN_HEIGHT_RATIO;

  if (!keyboardLikelyOpen) return null;

  const paddedHeight = Math.max(visibleHeight - VIEWPORT_PADDING_PX * 2, 120);

  return {
    top: `${offsetTop + VIEWPORT_PADDING_PX}px`,
    bottom: `${layoutHeight - offsetTop - visibleHeight + VIEWPORT_PADDING_PX}px`,
    left: `${offsetLeft + VIEWPORT_PADDING_PX}px`,
    right: `${layoutWidth - offsetLeft - visibleWidth + VIEWPORT_PADDING_PX}px`,
    maxHeight: `${paddedHeight}px`,
    margin: 'auto',
    transform: 'none',
  };
}

/**
 * Repositions fixed dialogs inside the visual viewport when the on-screen keyboard
 * shrinks it (common on iOS / iPadOS). Returns null when the keyboard is not open.
 */
export function useDialogVisualViewport(enabled = true) {
  const [layout, setLayout] = React.useState<DialogVisualViewportLayout | null>(
    null,
  );

  React.useEffect(() => {
    if (!enabled) {
      setLayout(null);
      return;
    }

    const visualViewport = window.visualViewport;
    if (!visualViewport) return;

    const update = () => {
      setLayout(
        computeDialogVisualViewportLayout(
          // Not `innerHeight`: with the keyboard open near the end of the page iOS
          // shrinks it, while fixed elements keep the full layout height.
          document.documentElement.clientHeight,
          visualViewport.height,
          visualViewport.offsetTop,
          window.innerWidth,
          visualViewport.width,
          visualViewport.offsetLeft,
        ),
      );
    };

    update();
    visualViewport.addEventListener('resize', update);
    visualViewport.addEventListener('scroll', update);
    window.addEventListener('orientationchange', update);

    return () => {
      visualViewport.removeEventListener('resize', update);
      visualViewport.removeEventListener('scroll', update);
      window.removeEventListener('orientationchange', update);
    };
  }, [enabled]);

  return layout;
}

const FOCUSABLE_FIELD_SELECTOR =
  'input:not([type="hidden"]), textarea, select, [contenteditable="true"]';

/** Space kept between the focused field and the edge of the scrolling area. */
export const FIELD_REVEAL_MARGIN_PX = 8;

type VerticalEdges = { top: number; bottom: number };

/**
 * How far a container must scroll so the field is inside it (positive = down).
 * A field taller than the container shows its top.
 */
export function computeFieldScrollDelta(container: VerticalEdges, field: VerticalEdges): number {
  const pastTop = field.top - container.top - FIELD_REVEAL_MARGIN_PX;
  if (pastTop < 0) return pastTop;
  const pastBottom = field.bottom - container.bottom + FIELD_REVEAL_MARGIN_PX;
  return pastBottom > 0 ? Math.min(pastBottom, pastTop) : 0;
}

function revealField(container: HTMLElement, field: HTMLElement) {
  const delta = computeFieldScrollDelta(
    container.getBoundingClientRect(),
    field.getBoundingClientRect(),
  );
  if (delta !== 0) container.scrollTop += delta;
}

/** Scroll focused fields into view inside a scrollable dialog shell. */
export function scrollDialogFieldIntoView(
  container: HTMLElement,
  target: EventTarget | null,
) {
  if (!(target instanceof HTMLElement)) return;
  if (!target.matches(FOCUSABLE_FIELD_SELECTOR)) return;

  requestAnimationFrame(() => revealField(container, target));
}

/**
 * Focus arrives before iOS opens the keyboard, and the dialog then animates to
 * its shorter height, so one measurement is always too early. While the keyboard
 * is open this follows the container's size and keeps the focused field inside.
 * Only a size change triggers it, so it never undoes the person's own scroll.
 */
export function useRevealFieldAboveKeyboard(
  containerRef: React.RefObject<HTMLElement | null>,
  layout: DialogVisualViewportLayout | null,
) {
  const keyboardOpen = layout !== null;

  React.useEffect(() => {
    const container = containerRef.current;
    if (!keyboardOpen || !container) return;

    const observer = new ResizeObserver(() => {
      const field = document.activeElement;
      if (!(field instanceof HTMLElement) || !container.contains(field)) return;
      if (field.matches(FOCUSABLE_FIELD_SELECTOR)) revealField(container, field);
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, [containerRef, keyboardOpen]);
}

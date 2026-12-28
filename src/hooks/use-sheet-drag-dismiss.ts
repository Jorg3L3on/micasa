import { useEffect, useRef } from 'react';

/** A slow drag closes past this distance; a flick closes at `FLICK_PX_PER_MS`. */
export const SHEET_CLOSE_DISTANCE_PX = 110;
const FLICK_PX_PER_MS = 0.6;
const FLICK_MIN_DISTANCE_PX = 24;
const AXIS_LOCK_PX = 8;

/** Whether letting go of the sheet here closes it. */
export const shouldCloseSheet = (distance: number, velocity: number): boolean =>
  distance >= SHEET_CLOSE_DISTANCE_PX ||
  (distance >= FLICK_MIN_DISTANCE_PX && velocity >= FLICK_PX_PER_MS);

/** Controls that use the same gesture themselves. */
const OWN_GESTURE_SELECTOR = '[role="slider"], input[type="range"], [data-no-sheet-drag]';

/** The sheet only moves when nothing between the finger and the sheet can still scroll up. */
const canStartDrag = (sheet: HTMLElement, target: EventTarget | null): boolean => {
  if (!(target instanceof Element)) return false;
  if (target.closest(OWN_GESTURE_SELECTOR)) return false;
  // Dragging inside the field being edited moves the caret.
  if (target === document.activeElement && target.matches('input, textarea')) return false;
  let node: Element | null = target;
  while (node && node !== sheet) {
    if (node.scrollTop > 0) return false;
    node = node.parentElement;
  }
  return true;
};

/**
 * Drag a bottom sheet down to close it. Works from anywhere in the sheet while
 * its body is scrolled to the top. `onClose` may refuse (busy form): the sheet
 * then goes back to its place.
 */
export const useSheetDragDismiss = (
  sheet: HTMLElement | null,
  { enabled, onClose }: { enabled: boolean; onClose: () => void },
) => {
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!sheet || !enabled) return;

    let start: { x: number; y: number } | null = null;
    let dragging = false;
    let distance = 0;
    let last = { y: 0, time: 0 };
    let velocity = 0;
    let resetTimer: number | undefined;

    const release = () => {
      sheet.style.transition = window.matchMedia('(prefers-reduced-motion: reduce)').matches
        ? 'none'
        : 'transform var(--motion-base) var(--ease-out-soft)';
      sheet.style.transform = '';
    };

    const handleStart = (event: TouchEvent) => {
      dragging = false;
      distance = 0;
      velocity = 0;
      const touch = event.touches[0];
      start =
        event.touches.length === 1 && canStartDrag(sheet, event.target)
          ? { x: touch.clientX, y: touch.clientY }
          : null;
      last = { y: touch.clientY, time: event.timeStamp };
    };

    const handleMove = (event: TouchEvent) => {
      if (!start) return;
      const touch = event.touches[0];
      const dx = touch.clientX - start.x;
      const dy = touch.clientY - start.y;
      if (!dragging) {
        if (Math.abs(dx) < AXIS_LOCK_PX && Math.abs(dy) < AXIS_LOCK_PX) return;
        if (dy <= Math.abs(dx)) {
          start = null;
          return;
        }
        dragging = true;
        window.clearTimeout(resetTimer);
        sheet.style.transition = 'none';
      }
      if (event.cancelable) event.preventDefault();
      distance = Math.max(0, dy);
      const elapsed = event.timeStamp - last.time;
      if (elapsed > 0) velocity = (touch.clientY - last.y) / elapsed;
      last = { y: touch.clientY, time: event.timeStamp };
      sheet.style.transform = `translateY(${distance}px)`;
    };

    const handleEnd = (event: TouchEvent) => {
      if (!dragging) return;
      dragging = false;
      start = null;
      if (event.type === 'touchend' && shouldCloseSheet(distance, velocity)) {
        // Keep the offset: the exit animation starts from it.
        onCloseRef.current();
        resetTimer = window.setTimeout(() => {
          if (sheet.dataset.state === 'open') release();
        }, 60);
        return;
      }
      release();
    };

    sheet.addEventListener('touchstart', handleStart, { passive: true });
    sheet.addEventListener('touchmove', handleMove, { passive: false });
    sheet.addEventListener('touchend', handleEnd);
    sheet.addEventListener('touchcancel', handleEnd);
    return () => {
      window.clearTimeout(resetTimer);
      sheet.removeEventListener('touchstart', handleStart);
      sheet.removeEventListener('touchmove', handleMove);
      sheet.removeEventListener('touchend', handleEnd);
      sheet.removeEventListener('touchcancel', handleEnd);
    };
  }, [sheet, enabled]);
};

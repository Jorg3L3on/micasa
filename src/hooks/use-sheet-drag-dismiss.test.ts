import { describe, expect, it } from 'vitest';
import { SHEET_CLOSE_DISTANCE_PX, shouldCloseSheet } from '@/hooks/use-sheet-drag-dismiss';

describe('shouldCloseSheet', () => {
  it('closes on a long drag, however slow', () => {
    expect(shouldCloseSheet(SHEET_CLOSE_DISTANCE_PX, 0)).toBe(true);
    expect(shouldCloseSheet(SHEET_CLOSE_DISTANCE_PX - 1, 0)).toBe(false);
  });

  it('closes on a short flick but not on a jitter', () => {
    expect(shouldCloseSheet(40, 0.8)).toBe(true);
    expect(shouldCloseSheet(10, 2)).toBe(false);
  });
});

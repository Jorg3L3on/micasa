import { describe, expect, it } from 'vitest';
import { searchForStep, stepFromSearch } from './step-history';

describe('step in the URL', () => {
  it('uses the number the person sees (Billeteras is 2 of 5)', () => {
    expect(searchForStep('', 0)).toBe('?paso=2');
    expect(searchForStep('?ownerType=user&paso=2', 3)).toBe('?ownerType=user&paso=5');
  });

  it('reads it back', () => {
    for (const step of [0, 1, 2, 3]) {
      expect(stepFromSearch(searchForStep('', step), 4)).toBe(step);
    }
  });

  it('ignores a missing or invalid step', () => {
    for (const search of ['', '?paso=', '?paso=1', '?paso=6', '?paso=abc', '?paso=-2']) {
      expect(stepFromSearch(search, 4)).toBeNull();
    }
  });
});

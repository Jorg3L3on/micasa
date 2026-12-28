import { describe, expect, it } from 'vitest';
import { fadeColor, getCardGlow, getLenderColor, getLenderInitials } from './lender-color';

describe('getLenderColor', () => {
  it('uses the brand when the lender is known', () => {
    expect(getLenderColor('BBVA')).toBe('#2563eb');
    expect(getLenderColor('Mi tarjeta', 'DIDI')).toBe('#ea580c');
  });

  it('gives FONACOT the app info color', () => {
    expect(getLenderColor('FONACOT')).toBe('var(--status-info)');
  });

  it('keeps the same color for the same name', () => {
    expect(getLenderColor('Tienda Sol')).toBe(getLenderColor(' tienda sol '));
  });
});

describe('getLenderInitials', () => {
  it('takes two letters', () => {
    expect(getLenderInitials('Tienda Sol')).toBe('TS');
    expect(getLenderInitials('Coppel')).toBe('CO');
    expect(getLenderInitials('Fonacot')).toBe('FC');
    expect(getLenderInitials('')).toBe('');
  });
});

describe('glow', () => {
  it('fades hex and variables the same way', () => {
    expect(fadeColor('var(--status-info)', 0.125)).toBe(
      'color-mix(in srgb, var(--status-info) 12.5%, transparent)',
    );
    expect(getCardGlow(null)).toBeUndefined();
  });
});

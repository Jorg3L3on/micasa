import { describe, expect, it } from 'vitest';
import { placePayoffLabels } from '@/components/wallets/liquidity/payoff-labels';

const row = (monthKey: string, ...eventNames: string[]) => ({ monthKey, eventNames });

describe('placePayoffLabels', () => {
  it('leaves out a name that would touch the previous one', () => {
    const rows = [
      row('01'),
      row('02', 'Tarjeta digital'),
      row('03', 'Préstamo personal'),
      row('04'),
      row('05', 'Lavadora'),
      row('06'),
    ];
    expect([...placePayoffLabels(rows, 300).keys()]).toEqual(['02', '05']);
    expect([...placePayoffLabels(rows, 1200).keys()]).toEqual(['02', '03', '05']);
  });

  it('opens the names at the ends inwards, so none leaves the plot', () => {
    const labels = placePayoffLabels([row('01', 'Uno largo'), row('02'), row('03', 'Tres largo')], 600);
    expect(labels.get('01')?.anchor).toBe('start');
    expect(labels.get('03')?.anchor).toBe('end');
  });

  it('counts several payoffs, shortens long names and waits for a width', () => {
    const labels = placePayoffLabels([row('01'), row('02', 'A', 'B'), row('03')], 600);
    expect(labels.get('02')).toEqual({ text: '2 pagos terminan', anchor: 'middle' });
    const long = placePayoffLabels([row('01', 'Una compra con un nombre muy largo')], 600);
    expect(long.get('01')?.text).toBe('Una compra con un no…');
    expect(placePayoffLabels([row('01', 'A')], 0).size).toBe(0);
  });
});

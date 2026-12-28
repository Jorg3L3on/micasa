import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { LenderRing } from '@/components/loans/loan-look';

const drawnArc = (pct: number) =>
  renderToStaticMarkup(
    <LenderRing name="Banco" providerIconKey={null} pct={pct} color="#fff" />,
  ).match(/stroke-dasharray="([\d.]+) /)?.[1];

describe('LenderRing', () => {
  it('is empty when nothing is paid', () => {
    expect(drawnArc(0)).toBeUndefined();
  });

  it('shows any payment, however small', () => {
    expect(Number(drawnArc(0.1))).toBeGreaterThan(0);
    expect(Number(drawnArc(50))).toBeCloseTo(Math.PI * 22);
  });
});

import { describe, expect, it } from 'vitest';
import { parseCalendarDate } from '@/lib/calendar-dates';
import {
  groupRegisteredPurchases,
  latestRegisteredCuotas,
} from '@/lib/finance/card-statement-cuotas';

/** `cuota` is [number, day]; the third value is the day it was marked as paid off. */
const cuota = (number: number, day: string, settledOn?: string, description = 'Pantalla') => ({
  id: `${number}@${day}`,
  description,
  amount: 500,
  payment_date: parseCalendarDate(day),
  created_at: parseCalendarDate(day),
  credit_installment_current: number,
  credit_installment_total: 6,
  installments_settled_at: settledOn ? parseCalendarDate(settledOn) : null,
});
type Row = ReturnType<typeof cuota>;

const purchases = (rows: Row[]) =>
  groupRegisteredPurchases(rows).map((purchase) => purchase.rows.map((row) => row.id));
const active = (rows: Row[]) => latestRegisteredCuotas(rows).map((row) => row.id);

describe('one purchase', () => {
  it('counts its months once, with the number in the name, in any order', () => {
    const rows = [
      cuota(3, '2026-05-10', undefined, 'Pantalla 3/6'),
      cuota(1, '2026-03-10', undefined, 'Pantalla 1 de 6'),
      cuota(2, '2026-04-10', undefined, 'Pantalla 2/6'),
    ];
    expect(purchases(rows)).toHaveLength(1);
    expect(active(rows)).toEqual(['3@2026-05-10']);
  });

  it('a month written one month early or late, or all on one day, is still the same one', () => {
    expect(purchases([cuota(1, '2026-03-10'), cuota(2, '2026-05-02'), cuota(3, '2026-05-10')])).toHaveLength(1);
    expect(purchases([cuota(1, '2026-05-10'), cuota(2, '2026-05-10'), cuota(3, '2026-05-10')])).toHaveLength(1);
  });

  it('a skipped month written down much later is still the same one', () => {
    const rows = [cuota(1, '2026-01-10'), cuota(4, '2026-04-10'), cuota(2, '2026-08-20')];
    expect(purchases(rows)).toHaveLength(1);
  });
});

describe('the same thing bought twice', () => {
  it('one statement apart: each goes on with its own months', () => {
    const rows = [cuota(1, '2026-03-10'), cuota(1, '2026-04-10')];
    expect(active(rows)).toEqual(['1@2026-03-10', '1@2026-04-10']);
    const next = [...rows, cuota(2, '2026-04-10'), cuota(2, '2026-05-10'), cuota(3, '2026-05-10')];
    expect(purchases(next)).toEqual([
      ['1@2026-03-10', '2@2026-04-10', '3@2026-05-10'],
      ['1@2026-04-10', '2@2026-05-10'],
    ]);
  });

  it('a repeated number later on is enough, without any cuota 1', () => {
    expect(purchases([cuota(3, '2026-03-10'), cuota(3, '2026-04-10')])).toHaveLength(2);
  });

  it('one statement apart with no repeated number still counts as one', () => {
    expect(purchases([cuota(2, '2026-04-10'), cuota(3, '2026-04-10')])).toHaveLength(1);
  });

  it('one statement apart, marking one leaves the other', () => {
    expect(active([cuota(1, '2026-03-10', '2026-04-20'), cuota(1, '2026-04-10')])).toEqual(['1@2026-04-10']);
    expect(active([cuota(1, '2026-03-10'), cuota(1, '2026-04-10', '2026-04-20')])).toEqual(['1@2026-03-10']);
  });

  it('after the first one was marked as paid off, even the same month', () => {
    const first = [cuota(1, '2026-05-10'), cuota(2, '2026-06-10', '2026-06-20')];
    expect(active([...first, cuota(1, '2026-06-25')])).toEqual(['1@2026-06-25']);
    expect(active([...first, cuota(1, '2026-06-25'), cuota(2, '2026-07-25')])).toEqual(['2@2026-07-25']);
    expect(active([...first, cuota(1, '2027-01-10')])).toEqual(['1@2027-01-10']);
  });

  it('when the first one never had its cuota 1 written down', () => {
    expect(active([cuota(2, '2026-06-10', '2026-06-20'), cuota(1, '2026-06-25')])).toEqual(['1@2026-06-25']);
  });

  it('before the first one was marked: only that one is paid off', () => {
    const rows = [cuota(1, '2026-01-10'), cuota(4, '2026-04-10', '2026-06-20'), cuota(1, '2026-05-10')];
    expect(active(rows)).toEqual(['1@2026-05-10']);
  });

  it('twins: marking one leaves the other', () => {
    const twin = { ...cuota(1, '2026-05-10'), id: 'twin' };
    expect(active([cuota(1, '2026-05-10'), twin])).toHaveLength(2);
    expect(active([cuota(1, '2026-05-10', '2026-06-20'), twin])).toEqual(['twin']);
    expect(active([twin, cuota(1, '2026-05-11', '2026-06-20')])).toEqual(['twin']);
  });

  it('both go on when neither is marked and their months do not match', () => {
    const rows = [cuota(1, '2026-01-10'), cuota(3, '2026-03-10'), cuota(1, '2026-04-10')];
    expect(active(rows)).toEqual(['3@2026-03-10', '1@2026-04-10']);
  });

  it('and marking both leaves none', () => {
    const rows = [
      cuota(2, '2026-02-10', '2026-02-20'),
      cuota(1, '2026-05-10', '2026-06-20'),
    ];
    expect(purchases(rows)).toHaveLength(2);
    expect(active(rows)).toEqual([]);
  });
});

describe('a late month does not bring a paid off purchase back', () => {
  const settled = [cuota(1, '2026-03-10'), cuota(3, '2026-05-10', '2026-06-20')];
  it.each([
    ['with its own date', cuota(2, '2026-04-10')],
    ['dated the day it was marked', cuota(2, '2026-06-20')],
    ['dated later', cuota(2, '2026-08-01')],
    ['a cuota after the last one', cuota(4, '2026-07-10')],
    ['a cuota after the last one, dated much later', cuota(4, '2026-12-10')],
  ])('%s', (_name, late) => {
    expect(active([...settled, late])).toEqual([]);
  });

  it('its first cuota, with its own date', () => {
    expect(active([cuota(3, '2026-05-10', '2026-06-20'), cuota(1, '2026-03-10')])).toEqual([]);
  });
});

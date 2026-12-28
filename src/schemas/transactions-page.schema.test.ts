import { describe, expect, it } from 'vitest';
import { transactionsPageQuerySchema } from './transactions-page.schema';

describe('transactionsPageQuerySchema', () => {
  it('defaults to the first chunk of the whole history', () => {
    expect(transactionsPageQuerySchema.parse({})).toEqual({ dir: 'asc', offset: 0 });
  });

  it('reads the URL filters like GET /api/transactions', () => {
    expect(
      transactionsPageQuerySchema.parse({ month: '3', year: '2026', period: '2', type: 'other' }),
    ).toMatchObject({ month: 3, year: 2026, period: 'SECOND', type: undefined });
    expect(transactionsPageQuerySchema.parse({ month: '', period: ' ' })).toEqual({
      dir: 'asc',
      offset: 0,
    });
  });

  it.each([
    { month: 'abc' },
    { period: 'THIRD' },
    { sort: 'id' },
    { sort: 'amount', dir: 'down' },
    { offset: '-1' },
    { offset: '1.5' },
    { q: 'x'.repeat(501) },
  ])('rejects %o', (query) => {
    expect(transactionsPageQuerySchema.safeParse(query).success).toBe(false);
  });
});

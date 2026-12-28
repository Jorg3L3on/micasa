import { beforeEach, describe, expect, it, vi } from 'vitest';

const { queryRaw } = vi.hoisted(() => ({ queryRaw: vi.fn() }));
vi.mock('@/lib/prisma', () => ({ default: { $queryRaw: queryRaw } }));

import { Prisma } from '@/generated/prisma/client';
import {
  listTransactionFilterOptions,
  listTransactionsPage,
} from '@/lib/finance/transactions-page.service';
import { transactionsPageQuerySchema } from '@/schemas/transactions-page.schema';

const house = { user_id: null, house_id: 10 } as const;
const user = { user_id: 7, house_id: null } as const;
const parse = (query: Record<string, string> = {}) => transactionsPageQuerySchema.parse(query);

/** The statement as Postgres gets it: text with placeholders, plus values. */
const sent = () => {
  const [strings, ...values] = queryRaw.mock.calls.at(-1)! as [TemplateStringsArray, ...unknown[]];
  const { sql, values: params } = Prisma.sql(strings, ...values);
  return { sql, params };
};

describe('listTransactionsPage', () => {
  beforeEach(() => {
    queryRaw.mockReset().mockResolvedValue([]);
  });

  it('scopes every table it reads to one owner', async () => {
    await listTransactionsPage(house, parse({ month: '3' }));
    const { sql } = sent();
    expect(sql.match(/\.house_id = \?/g)).toHaveLength(4);
    expect(sql.match(/\.user_id IS NULL/g)).toHaveLength(4);

    await listTransactionsPage(user, parse());
    expect(sent().sql.match(/\.user_id = \?/g)).toHaveLength(2);
    expect(sent().sql.match(/\.house_id IS NULL/g)).toHaveLength(2);
  });

  it('sends user text as parameters and escapes LIKE wildcards', async () => {
    const evil = `'; DROP TABLE "Expense"; -- 50%_\\`;
    await listTransactionsPage(house, parse({ q: evil, paymentMethod: evil }));
    const { sql, params } = sent();
    expect(sql).not.toContain('DROP TABLE');
    expect(params).toContain(evil);
    expect(params).toContain(`%'; drop table "expense"; -- 50\\%\\_\\\\%`);
  });

  it('filters incomes by their category, or by the one of their template', async () => {
    await listTransactionsPage(house, parse({ type: 'income', category: 'Nómina' }));
    const { sql, params } = sent();
    expect(sql).toMatch(/FROM "Income" i JOIN "Category" c ON c\.id = coalesce\(i\.category_id,/);
    expect(params).toContain('Nómina');
  });

  it('keeps the total when the offset is past the end', async () => {
    queryRaw.mockResolvedValue([{ total: 60, kind: null }]);
    await expect(listTransactionsPage(house, parse({ offset: '100' }))).resolves.toEqual({
      rows: [],
      total: 60,
    });
  });
});

describe('listTransactionFilterOptions', () => {
  it('lists each name once, sorted, with the icon of the most recent category', async () => {
    queryRaw.mockResolvedValue([
      { category: 'Super', icon: 'cart', payment_method: null },
      { category: 'Agua', icon: null, payment_method: null },
      { category: 'Super', icon: 'old', payment_method: null },
      { category: null, icon: null, payment_method: 'Oro' },
      { category: null, icon: null, payment_method: 'Efectivo' },
      { category: null, icon: null, payment_method: 'Oro' },
      { category: null, icon: null, payment_method: '' },
    ]);
    await expect(listTransactionFilterOptions(house, {})).resolves.toEqual({
      categories: [
        { name: 'Agua', icon: null },
        { name: 'Super', icon: 'cart' },
      ],
      paymentMethods: ['Efectivo', 'Oro'],
    });
  });
});

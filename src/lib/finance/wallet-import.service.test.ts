import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Prisma } from '@/generated/prisma/client';

const { tx, transaction, resolveOrCreateFortnight } = vi.hoisted(() => {
  const tx = {
    $queryRaw: vi.fn(),
    category: { findMany: vi.fn() },
    wallet: { findFirst: vi.fn(), update: vi.fn() },
    expense: { createMany: vi.fn() },
    income: { createMany: vi.fn() },
  };
  return {
    tx,
    transaction: vi.fn((fn: (client: typeof tx) => unknown) => fn(tx)),
    resolveOrCreateFortnight: vi.fn(),
  };
});

vi.mock('@/lib/prisma', () => ({ default: { $transaction: transaction } }));
vi.mock('@/lib/fortnights', () => ({ resolveOrCreateFortnight }));

import { importWalletMovements } from '@/lib/finance/wallet-import.service';

const HEADER = 'date,description,amount,category,type';
const run = (...lines: string[]) =>
  importWalletMovements({
    walletId: 6,
    ownerType: 'house',
    ownerId: 1,
    ownerFilter: { user_id: null, house_id: 1 },
    csv: [HEADER, ...lines].join('\n'),
  });
const saved = (mock: { mock: { calls: unknown[][] } }) =>
  mock.mock.calls.flatMap(
    ([arg]) => (arg as { data: Array<Record<string, unknown>> }).data,
  );
const setBalance = (amount: string, type = 'DEBIT_CARD') =>
  tx.wallet.findFirst.mockResolvedValue({
    type,
    amount: new Prisma.Decimal(amount),
    credit_limit: null,
    temporary_credit_limit: null,
  });

describe('importWalletMovements', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    tx.category.findMany.mockResolvedValue([{ id: 9, name: 'Despensa' }]);
    setBalance('100.00');
    resolveOrCreateFortnight.mockImplementation(
      async ({ month, period }: { month: number; period: string }) => ({
        id: month * 10 + (period === 'FIRST' ? 1 : 2),
        user_id: null,
        house_id: 1,
      }),
    );
  });

  it('checks the running balance in file order', async () => {
    const result = await run(
      '2026-11-03,a,80,Despensa,expense',
      '2026-11-03,b,30,Despensa,expense',
      '2026-11-04,c,10,,income',
      '2026-11-05,d,30,despensa,expense',
      '2026-11-05,e,0.01,Despensa,expense',
    );
    expect(result).toEqual({
      imported: 3,
      skipped: 2,
      errors: [
        { line: 3, message: 'Saldo insuficiente en la billetera' },
        { line: 6, message: 'Saldo insuficiente en la billetera' },
      ],
    });
    expect(saved(tx.expense.createMany).map((e) => e.description)).toEqual(['a', 'd']);
    expect(tx.wallet.update).toHaveBeenCalledExactlyOnceWith({
      where: { id: 6 },
      data: { amount: { decrement: 100 } },
    });
  });

  it('sums money exactly', async () => {
    setBalance('0.30');
    const result = await run(
      '2026-11-03,a,0.1,Despensa,expense',
      '2026-11-03,b,0.2,Despensa,expense',
      '2026-11-03,c,0.01,Despensa,expense',
    );
    expect(result.imported).toBe(2);
    expect(tx.wallet.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { amount: { decrement: 0.3 } } }),
    );
  });

  it('keeps the parse issues first and reports each bad row', async () => {
    const result = await run(
      '2026-13-20,mes,1,Despensa,expense',
      '2026-11-03,cat,1,Otra,expense',
      '2026-02-30,dia,1,,income',
      '03/11/2026,fecha,1,Despensa,expense',
      '2026-11-03,nul\0,1,Despensa,expense',
      '2026-11-03,grande,100000000,,income',
      '2026-11-03,tope,99999999.99,,income',
      '2026-11-03,ok,1,,income',
    );
    expect(result.imported).toBe(1);
    expect(result.errors).toEqual([
      { line: 5, message: 'Fecha inválida (usa YYYY-MM-DD)' },
      { line: 2, message: 'Invalid calendar date: 2026-13-15' },
      { line: 3, message: 'Categoría "Otra" no encontrada' },
      { line: 4, message: 'Invalid calendar date: 2026-02-30' },
      { line: 6, message: 'Descripción inválida' },
      { line: 7, message: 'El monto supera el máximo permitido' },
      { line: 8, message: 'El monto supera el máximo permitido' },
    ]);
  });

  it('resolves each fortnight once and uses one bulk insert per table', async () => {
    setBalance('5000.00');
    const lines = Array.from({ length: 200 }, (_, i) =>
      `2026-11-${String(1 + (i % 28)).padStart(2, '0')},m${i},1.5,Despensa,${i % 4 ? 'expense' : 'income'}`,
    );
    const result = await run(...lines);
    expect(result).toEqual({ imported: 200, skipped: 0, errors: [] });
    expect(resolveOrCreateFortnight).toHaveBeenCalledTimes(2);
    expect(tx.expense.createMany).toHaveBeenCalledTimes(1);
    expect(tx.income.createMany).toHaveBeenCalledTimes(1);
    expect(tx.wallet.update).toHaveBeenCalledTimes(1);
  });

  it('gives rows increasing creation times in file order', async () => {
    await run('2026-11-03,a,1,Despensa,expense', '2026-11-03,b,1,,income', '2026-11-03,c,1,Despensa,expense');
    const times = Object.fromEntries(
      [...saved(tx.expense.createMany), ...saved(tx.income.createMany)].map((r) => [
        r.description ?? r.source,
        (r.created_at as Date).getTime(),
      ]),
    );
    expect(times.b! - times.a!).toBe(1);
    expect(times.c! - times.b!).toBe(1);
    expect(times.c!).toBeLessThanOrEqual(Date.now());
  });

  it('retries a fortnight that another request created first', async () => {
    resolveOrCreateFortnight.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'x' }),
    );
    expect((await run('2026-11-03,a,1,Despensa,expense')).imported).toBe(1);
  });

  it('rejects the file on an unexpected database error', async () => {
    resolveOrCreateFortnight.mockRejectedValueOnce(new Error('connection lost'));
    await expect(run('2026-11-03,a,1,Despensa,expense')).rejects.toThrow('connection lost');
    expect(transaction).not.toHaveBeenCalled();
  });

  it('refuses a wallet that is no longer cash or debit', async () => {
    setBalance('100.00', 'CREDIT_CARD');
    await expect(run('2026-11-03,a,1,Despensa,expense')).rejects.toThrow();
    expect(tx.expense.createMany).not.toHaveBeenCalled();
  });

  it('touches nothing when no row can be read', async () => {
    expect(await run('mal,a,1,Despensa,expense')).toEqual({
      imported: 0,
      skipped: 1,
      errors: [{ line: 2, message: 'Fecha inválida (usa YYYY-MM-DD)' }],
    });
    expect(transaction).not.toHaveBeenCalled();
    expect(resolveOrCreateFortnight).not.toHaveBeenCalled();
  });
});

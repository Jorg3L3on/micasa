import { beforeEach, describe, expect, it, vi } from 'vitest';

const { applyWalletAmountDelta, state } = vi.hoisted(() => ({
  applyWalletAmountDelta: vi.fn(),
  state: { tx: null as unknown, prisma: null as unknown },
}));

vi.mock('@/lib/prisma', () => ({
  default: new Proxy(
    {},
    { get: (_t, k) => (state.prisma as Record<string, unknown>)[k as string] },
  ),
}));

vi.mock('@/lib/finance/wallet-accounting', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@/lib/finance/wallet-accounting')>();
  return { ...actual, applyWalletAmountDelta };
});

import {
  createExpense,
  deleteExpense,
  toggleExpensePaid,
  updateExpense,
} from '@/lib/finance/expense.service';

const owner = { user_id: 1, house_id: null };

const walletRow = (id: number) => ({
  id,
  type: 'DEBIT_CARD',
  user_id: 1,
  house_id: null,
  amount: 1000,
  credit_limit: null,
  temporary_credit_limit: null,
});

function setup(existing: Record<string, unknown>) {
  const expense = {
    id: 5,
    amount: 300,
    is_paid: true,
    wallet_debited: true,
    wallet_id: 20,
    user_id: 1,
    house_id: null,
    loan_payment_id: null,
    description: 'x',
    payment_date: null,
    created_at: new Date('2026-09-23T12:00:00.000Z'),
    wallet: { id: 20, name: 'W', type: 'DEBIT_CARD' },
    category: null,
    loan_payment: null,
    transferAsUser: null,
    credit_card_payment: null,
    bank_charge_payment: null,
    ...existing,
  };
  const expenseUpdate = vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({
    ...expense,
    ...data,
  }));
  const expenseCreate = vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({
    id: 9,
    created_at: new Date('2026-09-23T12:00:00.000Z'),
    ...data,
    wallet: { id: 20, name: 'W' },
    category: null,
  }));
  const tx = {
    expense: {
      findFirst: vi.fn(async () => expense),
      update: expenseUpdate,
      delete: vi.fn(),
      create: expenseCreate,
    },
    wallet: {
      findUnique: vi.fn(async ({ where }: { where: { id: number } }) =>
        walletRow(where.id),
      ),
      findFirst: vi.fn(async ({ where }: { where: { id: number } }) =>
        walletRow(where.id),
      ),
    },
    fortnight: {
      findUnique: vi.fn(async () => ({ id: 1, user_id: 1, house_id: null, period: 'FIRST' })),
      findFirst: vi.fn(async () => ({ id: 1, user_id: 1, house_id: null })),
    },
    category: { findUnique: vi.fn(), findFirst: vi.fn() },
    transfer: { findFirst: vi.fn(async () => null) },
    creditCardPayment: { findFirst: vi.fn(async () => null) },
  };
  state.prisma = {
    ...tx,
    $transaction: async (fn: (t: unknown) => unknown) => fn(tx),
  };
  return { expenseUpdate, expenseCreate };
}

describe.each([
  ['with discount', true, [-300]],
  ['sin descontar', false, []],
])('paid expense %s', (_label, debited, reversal) => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('delete reverses only when the wallet moved', async () => {
    setup({ wallet_debited: debited });
    await deleteExpense({ id: 5, ownerFilter: owner });
    expect(applyWalletAmountDelta.mock.calls.map((c) => c[2])).toEqual(
      debited ? [300] : [],
    );
  });

  it('unpay reverses only when the wallet moved', async () => {
    const { expenseUpdate } = setup({ wallet_debited: debited });
    await toggleExpensePaid({ id: 5, paid: false, ownerFilter: owner });
    expect(applyWalletAmountDelta.mock.calls.map((c) => c[2])).toEqual(
      debited ? [300] : [],
    );
    expect(expenseUpdate.mock.calls[0][0].data.wallet_debited).toBe(false);
  });

  it('edit amount moves only the difference when the wallet moved', async () => {
    setup({ wallet_debited: debited });
    await updateExpense({ id: 5, ownerFilter: owner, amount: 500 });
    const total = applyWalletAmountDelta.mock.calls.reduce(
      (sum, c) => sum + c[2],
      0,
    );
    expect(total).toBe(debited ? -200 : 0);
    expect(applyWalletAmountDelta).toHaveBeenCalledTimes(debited ? 1 : 0);
  });

  it('change wallet moves money only when the wallet moved', async () => {
    const { expenseUpdate } = setup({ wallet_debited: debited });
    await updateExpense({ id: 5, ownerFilter: owner, walletId: 21 });
    const byWallet = Object.fromEntries(
      applyWalletAmountDelta.mock.calls.map((c) => [c[1], c[2]]),
    );
    expect(byWallet).toEqual(debited ? { 20: 300, 21: -300 } : {});
    expect(expenseUpdate.mock.calls[0][0].data.wallet_debited).toBe(debited);
    void reversal;
  });

  it('create records whether the wallet moved', async () => {
    const { expenseCreate } = setup({});
    await createExpense({
      fortnightId: 1,
      categoryId: null,
      description: 'x',
      amount: 300,
      isPaid: true,
      walletId: 20,
      applyWalletDelta: debited,
    });
    expect(expenseCreate.mock.calls[0][0].data.wallet_debited).toBe(debited);
    expect(applyWalletAmountDelta).toHaveBeenCalledTimes(debited ? 1 : 0);
  });
});

describe('marking paid', () => {
  beforeEach(() => vi.clearAllMocks());

  it('records whether the wallet moved', async () => {
    const { expenseUpdate } = setup({ is_paid: false, wallet_debited: false });
    await toggleExpensePaid({
      id: 5,
      paid: true,
      ownerFilter: owner,
      applyWalletDelta: false,
    });
    expect(expenseUpdate.mock.calls[0][0].data.wallet_debited).toBe(false);
    expect(applyWalletAmountDelta).not.toHaveBeenCalled();
  });

  it('edit that marks an unpaid row paid debits it', async () => {
    const { expenseUpdate } = setup({ is_paid: false, wallet_debited: false });
    await updateExpense({ id: 5, ownerFilter: owner, isPaid: true });
    expect(expenseUpdate.mock.calls[0][0].data.wallet_debited).toBe(true);
    expect(applyWalletAmountDelta).toHaveBeenCalledWith(expect.anything(), 20, -300);
  });
});

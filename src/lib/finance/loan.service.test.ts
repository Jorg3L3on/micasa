import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const {
  findFirstWallet,
  findFirstIncomeTemplate,
  findFirstLoan,
  createLoan,
  updateLoan,
  findManyLoanPayment,
  transaction,
  txFindFirstLoanPayment,
  txUpdateLoanPayment,
  txFindManyLoanPayment,
  txFindFirstWallet,
  txUpdateWallet,
  txFindFirstLoan,
  txUpdateLoan,
  txDeleteLoan,
  txDeleteExpense,
  resolveOrCreateFortnight,
  createExpenseInTransaction,
} = vi.hoisted(() => ({
  findFirstWallet: vi.fn(),
  findFirstIncomeTemplate: vi.fn(),
  findFirstLoan: vi.fn(),
  createLoan: vi.fn(),
  updateLoan: vi.fn(),
  findManyLoanPayment: vi.fn(),
  transaction: vi.fn(),
  txFindFirstLoanPayment: vi.fn(),
  txUpdateLoanPayment: vi.fn(),
  txFindManyLoanPayment: vi.fn(),
  txFindFirstWallet: vi.fn(),
  txUpdateWallet: vi.fn(),
  txFindFirstLoan: vi.fn(),
  txUpdateLoan: vi.fn(),
  txDeleteLoan: vi.fn(),
  txDeleteExpense: vi.fn(),
  resolveOrCreateFortnight: vi.fn(),
  createExpenseInTransaction: vi.fn(),
}));

vi.mock('@/lib/prisma', () => ({
  default: {
    $transaction: transaction,
    wallet: {
      findFirst: findFirstWallet,
    },
    incomeTemplate: {
      findFirst: findFirstIncomeTemplate,
    },
    loan: {
      create: createLoan,
      findFirst: findFirstLoan,
      update: updateLoan,
    },
    loanPayment: {
      findMany: findManyLoanPayment,
    },
  },
}));

vi.mock('@/lib/fortnights', () => ({
  resolveOrCreateFortnight,
}));

vi.mock('@/lib/finance/expense.service', () => ({
  createExpenseInTransaction,
}));

vi.mock('@/lib/finance/lender-resolve', () => ({
  resolveLenderForLoanInput: vi.fn(
    async (
      _ownerType: string,
      _ownerId: number,
      _ownerFilter: unknown,
      input: { lender?: string | null; lenderId?: number | null },
    ) => ({
      id: 99,
      name: input.lender?.trim() || 'DiDi',
    }),
  ),
}));

import {
  aggregateLoanPaymentsForFortnights,
  createLoanForOwner,
  deleteLoanForOwner,
  listLoanPaymentsDueInPlannerMonth,
  listLoanPaymentsForPlannerMonth,
  sumPlannerLoanDueForFortnight,
  updateLoanForOwner,
  updateLoanPaymentForOwner,
  batchUpdateLoanPaymentsForOwner,
} from '@/lib/finance/loan.service';
import { parseCalendarDate } from '@/lib/calendar-dates';

const ownerFilter = { user_id: 1, house_id: null } as const;

const baseInput = {
  name: 'Prestamo DiDi',
  lender: 'DiDi',
  type: 'PERSONAL' as const,
  principalAmount: 3000,
  paymentAmount: 500,
  paymentCount: 6,
  frequency: 'FORTNIGHTLY' as const,
  startDate: '2026-05-18',
  paymentSource: 'WALLET' as const,
  sourceWalletId: 10,
  linkedWalletId: null,
  incomeTemplateId: null,
  notes: null,
};

const baseLoanRecord = {
  id: 5,
  name: 'Préstamo DiDi',
  lender: 'DiDi',
  lender_id: 99,
  type: 'PERSONAL',
  status: 'ACTIVE',
  principal_amount: '3000',
  payment_amount: '500',
  payment_count: 6,
  frequency: 'FORTNIGHTLY',
  start_date: parseCalendarDate('2026-05-18'),
  payment_source: 'WALLET',
  source_wallet_id: 10,
  source_wallet: { name: 'BBVA' },
  linked_wallet_id: null,
  linked_wallet: null,
  income_template_id: null,
  income_template: null,
  notes: null,
  payments: [],
};

describe('createLoanForOwner', () => {
  beforeEach(() => {
    findFirstWallet.mockReset();
    findFirstIncomeTemplate.mockReset();
    findFirstLoan.mockReset();
    createLoan.mockReset();
    updateLoan.mockReset();
    findManyLoanPayment.mockReset();
    findFirstIncomeTemplate.mockResolvedValue(null);
  });

  it('rejects credit wallets as loan payment sources', async () => {
    findFirstWallet.mockResolvedValueOnce({
      id: 10,
      type: 'CREDIT_CARD',
    });

    await expect(
      createLoanForOwner('user', 1, ownerFilter, baseInput),
    ).rejects.toThrow('efectivo o débito');
    expect(createLoan).not.toHaveBeenCalled();
  });

  it('creates a payment schedule for wallet-paid loans', async () => {
    findFirstWallet.mockResolvedValueOnce({
      id: 10,
      type: 'DEBIT_CARD',
    });
    createLoan.mockImplementation(async (args) => ({
      id: 1,
      name: args.data.name,
      lender: args.data.lender,
      lender_id: args.data.lender_id ?? 99,
      type: args.data.type,
      status: 'ACTIVE',
      principal_amount: args.data.principal_amount,
      payment_amount: args.data.payment_amount,
      payment_count: args.data.payment_count,
      frequency: args.data.frequency,
      start_date: args.data.start_date,
      payment_source: args.data.payment_source,
      source_wallet_id: args.data.source_wallet_id,
      source_wallet: { name: 'BBVA' },
      linked_wallet_id: null,
      linked_wallet: null,
      income_template_id: null,
      income_template: null,
      notes: null,
      payments: args.data.payments.create.map(
        (payment: {
          sequence: number;
          due_date: Date;
          amount: string;
          source_wallet_id: number;
        }) => ({
          id: payment.sequence,
          loan_id: 1,
          sequence: payment.sequence,
          due_date: payment.due_date,
          amount: payment.amount,
          status: 'SCHEDULED',
          paid_at: null,
          source_wallet_id: payment.source_wallet_id,
          source_wallet: { name: 'BBVA' },
          note: null,
        }),
      ),
    }));

    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-05-01T18:00:00.000Z'));
    try {
      const loan = await createLoanForOwner('user', 1, ownerFilter, baseInput);

      expect(createLoan).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            user_id: 1,
            house_id: null,
            lender: 'DiDi',
            lender_id: 99,
            source_wallet_id: 10,
            payments: {
              create: expect.arrayContaining([
                expect.objectContaining({
                  sequence: 1,
                  due_date: new Date('2026-06-01T00:00:00.000Z'),
                }),
                expect.objectContaining({ sequence: 6 }),
              ]),
            },
          }),
        }),
      );
      expect(loan.payments).toHaveLength(6);
      expect(loan.nextPayment?.dueDate).toBe('2026-06-01');
      expect(loan.overduePayment).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('updateLoanForOwner', () => {
  beforeEach(() => {
    findFirstWallet.mockReset();
    findFirstIncomeTemplate.mockReset();
    findFirstLoan.mockReset();
    updateLoan.mockReset();
  });

  it('updates safe metadata and relationships in the owner context', async () => {
    findFirstLoan.mockResolvedValueOnce({
      id: 5,
      status: 'ACTIVE',
      payment_source: 'PAYROLL_DEDUCTION',
    });
    findFirstWallet.mockResolvedValueOnce({ id: 11 });
    findFirstIncomeTemplate.mockResolvedValueOnce({ id: 12 });
    updateLoan.mockResolvedValueOnce({
      ...baseLoanRecord,
      name: 'Crédito nómina',
      lender: 'Empresa',
      type: 'PAYROLL',
      payment_source: 'PAYROLL_DEDUCTION',
      source_wallet_id: null,
      source_wallet: null,
      linked_wallet_id: 11,
      linked_wallet: { name: 'Cuenta nómina' },
      income_template_id: 12,
      income_template: { name: 'Nómina' },
      notes: 'Ajuste administrativo',
    });

    const loan = await updateLoanForOwner(5, ownerFilter, {
      name: 'Crédito nómina',
      lender: 'Empresa',
      linkedWalletId: 11,
      incomeTemplateId: 12,
      notes: 'Ajuste administrativo',
    });

    expect(updateLoan).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 5 },
        data: expect.objectContaining({
          name: 'Crédito nómina',
          lender: 'Empresa',
          linked_wallet_id: 11,
          income_template_id: 12,
          notes: 'Ajuste administrativo',
        }),
      }),
    );
    expect(loan.linkedWalletName).toBe('Cuenta nómina');
    expect(loan.incomeTemplateName).toBe('Nómina');
  });

  it('corrects how much was lent without touching the installments', async () => {
    findFirstLoan.mockResolvedValueOnce({ id: 5, status: 'ACTIVE', payment_source: 'WALLET' });
    updateLoan.mockResolvedValueOnce({ ...baseLoanRecord, principal_amount: '2800.5' });

    const loan = await updateLoanForOwner(5, ownerFilter, { principalAmount: 2800.5 });

    expect(updateLoan).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 5 }, data: { principal_amount: '2800.5' } }),
    );
    expect(loan.principalAmount).toBe(2800.5);
  });

  it('enforces owner context before updating a loan', async () => {
    findFirstLoan.mockResolvedValueOnce(null);

    await expect(
      updateLoanForOwner(999, ownerFilter, { name: 'Otro préstamo' }),
    ).rejects.toThrow('Préstamo no encontrado');
    expect(updateLoan).not.toHaveBeenCalled();
  });

  it('pauses active loans without changing payment history', async () => {
    findFirstLoan.mockResolvedValueOnce({
      id: 5,
      status: 'ACTIVE',
      payment_source: 'WALLET',
    });
    updateLoan.mockResolvedValueOnce({
      ...baseLoanRecord,
      status: 'PAUSED',
    });

    const loan = await updateLoanForOwner(5, ownerFilter, { status: 'PAUSED' });

    expect(updateLoan).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 5 },
        data: expect.objectContaining({ status: 'PAUSED' }),
      }),
    );
    expect(loan.status).toBe('PAUSED');
  });

  it('prevents cancelled loans from being reactivated', async () => {
    findFirstLoan.mockResolvedValueOnce({
      id: 5,
      status: 'CANCELLED',
      payment_source: 'WALLET',
    });

    await expect(
      updateLoanForOwner(5, ownerFilter, { status: 'ACTIVE' }),
    ).rejects.toThrow('Solo los préstamos pausados se pueden reanudar');
    expect(updateLoan).not.toHaveBeenCalled();
  });
});

describe('late loan payments in the planner', () => {
  const row = (id: number, due: string, patch: Record<string, unknown> = {}, source = 'WALLET') => ({
    id,
    loan_id: 5,
    sequence: id,
    due_date: parseCalendarDate(due),
    amount: '100',
    status: 'SCHEDULED',
    paid_at: null,
    source_wallet_id: 10,
    source_wallet: { name: 'BBVA' },
    linked_expense: null,
    note: null,
    ...patch,
    loan: {
      id: 5,
      name: 'Moto',
      lender: 'Banco',
      type: 'PERSONAL',
      payment_source: source,
      linked_wallet_id: null,
      linked_wallet: null,
      income_template: null,
    },
  });
  const rows = [
    row(1, '2026-05-10'),
    row(2, '2026-06-03'),
    row(3, '2026-06-08', { status: 'PAID', paid_at: parseCalendarDate('2026-06-08') }),
    row(4, '2026-06-09', {}, 'PAYROLL_DEDUCTION'),
    row(5, '2026-06-18'),
    row(6, '2026-07-03'),
  ];
  const ids = (items: Array<{ id: number }>) => items.map((item) => item.id);

  beforeEach(() => {
    // Second quincena of june: the 10 may and 3 june cuotas are late.
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-06-20T18:00:00Z') });
    findManyLoanPayment.mockReset().mockImplementation(async ({ where }) => {
      const range = where.OR ?? [where];
      return rows.filter((item) =>
        range.some(
          ({ due_date, status }: { due_date: { gte?: Date; lte?: Date; lt?: Date }; status?: unknown }) =>
            (typeof status !== 'string' || item.status === status) &&
            (due_date.lt
              ? item.due_date < due_date.lt
              : item.due_date >= due_date.gte! &&
                item.due_date.toISOString().slice(0, 10) <= due_date.lte!.toISOString().slice(0, 10)),
        ),
      );
    });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('waits in the quincena of today, and nowhere else', async () => {
    const june = await listLoanPaymentsForPlannerMonth(ownerFilter, 2026, 6);
    expect(ids(june.second)).toEqual([1, 2, 5]);
    // The paid one and the payroll one stay on their day.
    expect(ids(june.first)).toEqual([3, 4]);
    const may = await listLoanPaymentsForPlannerMonth(ownerFilter, 2026, 5);
    expect(ids([...may.first, ...may.second])).toEqual([]);
    const july = await listLoanPaymentsForPlannerMonth(ownerFilter, 2026, 7);
    expect(ids([...july.first, ...july.second])).toEqual([6]);
  });

  it('counts in what the quincena still has to pay', async () => {
    expect((await sumPlannerLoanDueForFortnight(ownerFilter, 2026, 6, 'SECOND')).wallet).toEqual({
      total: 300,
      count: 1,
    });
    expect((await sumPlannerLoanDueForFortnight(ownerFilter, 2026, 6, 'FIRST')).wallet.total).toBe(0);
  });

  it('gives the alerts the same total as the Panel', async () => {
    const second = {
      id: 1,
      start_date: parseCalendarDate('2026-06-15'),
      end_date: parseCalendarDate('2026-06-29'),
    };
    expect((await aggregateLoanPaymentsForFortnights(ownerFilter, [second])).pendingTotal).toBe(300);
  });

  it('keeps the list by due date as it was', async () => {
    const june = await listLoanPaymentsDueInPlannerMonth(ownerFilter, 2026, 6);
    expect(ids(june.first)).toEqual([2, 3, 4]);
    expect(ids(june.second)).toEqual([5]);
  });
});

describe('sumPlannerLoanDueForFortnight', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-06-05T18:00:00Z') });
    findManyLoanPayment.mockReset().mockResolvedValue([]);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('splits scheduled wallet and payroll installments for the fortnight', async () => {
    findManyLoanPayment.mockResolvedValueOnce([
      {
        id: 1,
        loan_id: 5,
        sequence: 1,
        due_date: parseCalendarDate('2026-06-10'),
        amount: '200',
        status: 'SCHEDULED',
        paid_at: null,
        source_wallet_id: 10,
        source_wallet: { name: 'BBVA' },
        linked_expense: null,
        note: null,
        loan: {
          id: 5,
          name: 'DiDi',
          lender: 'DiDi',
          type: 'PERSONAL',
          payment_source: 'WALLET',
          linked_wallet_id: null,
          linked_wallet: null,
          income_template: null,
        },
      },
      {
        id: 2,
        loan_id: 6,
        sequence: 1,
        due_date: parseCalendarDate('2026-06-14'),
        amount: '2800',
        status: 'SCHEDULED',
        paid_at: null,
        source_wallet_id: null,
        source_wallet: null,
        linked_expense: null,
        note: null,
        loan: {
          id: 6,
          name: 'FONACOT',
          lender: 'Banco',
          type: 'PAYROLL',
          payment_source: 'PAYROLL_DEDUCTION',
          linked_wallet_id: null,
          linked_wallet: null,
          income_template: { name: 'Nómina B' },
        },
      },
    ]);

    const result = await sumPlannerLoanDueForFortnight(ownerFilter, 2026, 6, 'FIRST');

    expect(result).toEqual({
      wallet: { total: 200, count: 1 },
      payroll: { total: 2800, count: 1 },
    });
  });

  it('counts one visible payroll row when the same lender has two dues', async () => {
    const payrollLoan = {
      name: 'Descuento de nómina',
      lender: 'Patronal',
      type: 'PAYROLL',
      payment_source: 'PAYROLL_DEDUCTION',
      linked_wallet_id: null,
      linked_wallet: null,
      income_template: { name: 'Nómina' },
    };
    findManyLoanPayment.mockResolvedValueOnce([
      {
        id: 11,
        loan_id: 8,
        sequence: 1,
        due_date: parseCalendarDate('2026-06-10'),
        amount: '1500',
        status: 'SCHEDULED',
        paid_at: null,
        source_wallet_id: null,
        source_wallet: null,
        linked_expense: null,
        note: null,
        loan: { id: 8, ...payrollLoan },
      },
      {
        id: 12,
        loan_id: 9,
        sequence: 1,
        due_date: parseCalendarDate('2026-06-12'),
        amount: '900',
        status: 'SCHEDULED',
        paid_at: null,
        source_wallet_id: null,
        source_wallet: null,
        linked_expense: null,
        note: null,
        loan: { id: 9, ...payrollLoan },
      },
    ]);

    const result = await sumPlannerLoanDueForFortnight(ownerFilter, 2026, 6, 'FIRST');

    expect(result.payroll).toEqual({ total: 2400, count: 1 });
    expect(result.wallet).toEqual({ total: 0, count: 0 });
  });
});

describe('listLoanPaymentsForPlannerMonth', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-06-05T18:00:00Z') });
    findManyLoanPayment.mockReset().mockResolvedValue([]);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('excludes paused and cancelled loans from planning visibility', async () => {
    findManyLoanPayment.mockResolvedValueOnce([]);

    await listLoanPaymentsForPlannerMonth(ownerFilter, 2026, 6);

    expect(findManyLoanPayment).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          loan: expect.objectContaining({
            status: { in: ['ACTIVE', 'PAID_OFF'] },
          }),
        }),
      }),
    );
  });

  it('carries the lender provider icon key from the loaded lender', async () => {
    const loan = {
      name: 'Préstamo personal',
      lender: 'Banco Ejemplo',
      lender_id: 3,
      type: 'PERSONAL',
      payment_source: 'WALLET',
      source_wallet_id: null,
      source_wallet: null,
      linked_wallet_id: null,
      linked_wallet: null,
      income_template: null,
    };
    const row = {
      sequence: 1,
      amount: '700',
      status: 'SCHEDULED',
      paid_at: null,
      source_wallet_id: null,
      source_wallet: null,
      linked_expense: null,
      note: null,
    };
    findManyLoanPayment.mockResolvedValueOnce([
      {
        ...row,
        id: 31,
        loan_id: 6,
        due_date: parseCalendarDate('2026-07-08'),
        loan: { id: 6, ...loan, lender_entity: { provider_icon_key: 'BBVA' } },
      },
      {
        ...row,
        id: 32,
        loan_id: 7,
        due_date: parseCalendarDate('2026-07-20'),
        loan: { id: 7, ...loan, lender_id: null, lender_entity: null },
      },
    ]);

    const result = await listLoanPaymentsForPlannerMonth(ownerFilter, 2026, 7);

    expect(findManyLoanPayment).toHaveBeenCalledWith(
      expect.objectContaining({
        include: expect.objectContaining({
          loan: expect.objectContaining({
            include: expect.objectContaining({
              lender_entity: { select: { provider_icon_key: true } },
            }),
          }),
        }),
      }),
    );
    expect(result.first[0]?.lenderProviderIconKey).toBe('BBVA');
    expect(result.second[0]?.lenderProviderIconKey).toBeNull();
  });
});

describe('aggregateLoanPaymentsForFortnights', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-06-05T18:00:00Z') });
    findManyLoanPayment.mockReset().mockResolvedValue([]);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const currentFortnight = [
    {
      id: 90,
      start_date: parseCalendarDate('2026-06-01'),
      end_date: parseCalendarDate('2026-06-15'),
    },
  ];

  it('surfaces scheduled loan payments as upcoming obligations with loan context', async () => {
    findManyLoanPayment.mockResolvedValueOnce([
      {
        id: 22,
        loan_id: 5,
        sequence: 1,
        due_date: parseCalendarDate('2026-06-10'),
        amount: '150',
        status: 'SCHEDULED',
        paid_at: null,
        source_wallet_id: 10,
        source_wallet: { name: 'BBVA' },
        linked_expense: null,
        note: null,
        loan: {
          id: 5,
          name: 'Préstamo DiDi',
          lender: 'DiDi',
          payment_source: 'WALLET',
        },
      },
    ]);

    const aggregate = await aggregateLoanPaymentsForFortnights(
      ownerFilter,
      currentFortnight,
    );

    expect(aggregate).toMatchObject({
      total: 150,
      paidTotal: 0,
      pendingTotal: 150,
      count: 1,
      pendingCount: 1,
    });
    expect(aggregate.upcoming[0]).toMatchObject({
      id: 22,
      loanId: 5,
      loanName: 'Préstamo DiDi',
      lender: 'DiDi',
      dueDate: '2026-06-10',
      amount: 150,
      sourceWalletId: 10,
      sourceWalletName: 'BBVA',
    });
  });

  it('does not add paid generated-expense loan payments to planning totals', async () => {
    findManyLoanPayment.mockResolvedValueOnce([
      {
        id: 22,
        loan_id: 5,
        sequence: 1,
        due_date: parseCalendarDate('2026-06-10'),
        amount: '150',
        status: 'PAID',
        paid_at: parseCalendarDate('2026-06-10'),
        source_wallet_id: 10,
        source_wallet: { name: 'BBVA' },
        linked_expense: { id: 321 },
        note: null,
        loan: {
          id: 5,
          name: 'Préstamo DiDi',
          lender: 'DiDi',
          payment_source: 'WALLET',
        },
      },
    ]);

    const aggregate = await aggregateLoanPaymentsForFortnights(
      ownerFilter,
      currentFortnight,
    );

    expect(aggregate).toMatchObject({
      total: 0,
      paidTotal: 0,
      pendingTotal: 0,
      count: 1,
      pendingCount: 0,
    });
    expect(aggregate.upcoming).toEqual([]);
  });

  it('does not add paid lender-batch loan payments to planning totals', async () => {
    findManyLoanPayment.mockResolvedValueOnce([
      {
        id: 22,
        loan_id: 5,
        sequence: 1,
        due_date: parseCalendarDate('2026-06-10'),
        amount: '150',
        status: 'PAID',
        paid_at: parseCalendarDate('2026-06-10'),
        source_wallet_id: 10,
        source_wallet: { name: 'BBVA' },
        linked_expense: null,
        lender_payment_id: 70,
        note: null,
        loan: {
          id: 5,
          name: 'Préstamo DiDi',
          lender: 'DiDi',
          payment_source: 'WALLET',
        },
      },
    ]);

    const aggregate = await aggregateLoanPaymentsForFortnights(
      ownerFilter,
      currentFortnight,
    );

    expect(aggregate).toMatchObject({
      total: 0,
      paidTotal: 0,
      pendingTotal: 0,
      count: 1,
      pendingCount: 0,
    });
  });
});

const tx = {
  loanPayment: {
    findFirst: txFindFirstLoanPayment,
    update: txUpdateLoanPayment,
    findMany: txFindManyLoanPayment,
  },
  wallet: {
    findFirst: txFindFirstWallet,
    update: txUpdateWallet,
  },
  loan: {
    findFirst: txFindFirstLoan,
    update: txUpdateLoan,
    delete: txDeleteLoan,
  },
  expense: {
    delete: txDeleteExpense,
  },
  category: {
    findFirst: vi.fn(),
    findMany: vi.fn(),
    create: vi.fn(),
  },
};

describe('deleteLoanForOwner', () => {
  beforeEach(() => {
    transaction.mockReset();
    txFindFirstLoan.mockReset();
    txUpdateWallet.mockReset();
    txDeleteExpense.mockReset();
    txDeleteLoan.mockReset();

    transaction.mockImplementation((fn) => fn(tx));
  });

  it('deletes the loan schedule and generated expenses while reversing wallet movements', async () => {
    txFindFirstLoan.mockResolvedValueOnce({
      id: 5,
      payment_source: 'WALLET',
      payments: [
        {
          id: 22,
          status: 'PAID',
          amount: '150',
          source_wallet_id: 10,
          linked_expense: {
            id: 300,
            wallet_id: 10,
            amount: '150',
            is_paid: true,
            wallet: { type: 'DEBIT_CARD' },
          },
        },
        {
          id: 23,
          status: 'SCHEDULED',
          amount: '150',
          source_wallet_id: 10,
          linked_expense: null,
        },
      ],
    });
    txDeleteExpense.mockResolvedValueOnce({ id: 300 });
    txDeleteLoan.mockResolvedValueOnce({ id: 5 });

    const result = await deleteLoanForOwner(5, ownerFilter);

    expect(txFindFirstLoan).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 5, ...ownerFilter },
      }),
    );
    expect(txUpdateWallet).toHaveBeenCalledWith({
      where: { id: 10 },
      data: { amount: { increment: 150 } },
    });
    expect(txDeleteExpense).toHaveBeenCalledWith({ where: { id: 300 } });
    expect(txDeleteLoan).toHaveBeenCalledWith({ where: { id: 5 } });
    expect(result).toEqual({
      loanId: 5,
      deletedPayments: 2,
      deletedGeneratedExpenses: 1,
      reversedWalletMovements: 1,
    });
  });

  it('enforces owner context before deleting a loan', async () => {
    txFindFirstLoan.mockResolvedValueOnce(null);

    await expect(deleteLoanForOwner(999, ownerFilter)).rejects.toThrow(
      'Préstamo no encontrado',
    );

    expect(txDeleteExpense).not.toHaveBeenCalled();
    expect(txDeleteLoan).not.toHaveBeenCalled();
  });
});

const scheduledWalletPayment = {
  id: 22,
  loan_id: 5,
  sequence: 1,
  due_date: parseCalendarDate('2026-06-10'),
  amount: '150',
  status: 'SCHEDULED',
  paid_at: null,
  source_wallet_id: 10,
  note: null,
  linked_expense: null,
  loan: {
    id: 5,
    name: 'Préstamo DiDi',
    lender: 'DiDi',
    payment_source: 'WALLET',
  },
};

describe('updateLoanPaymentForOwner', () => {
  beforeEach(() => {
    findFirstWallet.mockReset();
    transaction.mockReset();
    txFindFirstLoanPayment.mockReset();
    txUpdateLoanPayment.mockReset();
    txFindManyLoanPayment.mockReset();
    txFindFirstWallet.mockReset();
    txUpdateWallet.mockReset();
    txUpdateLoan.mockReset();
    txDeleteExpense.mockReset();
    resolveOrCreateFortnight.mockReset();
    createExpenseInTransaction.mockReset();
    tx.category.findFirst.mockReset();
    tx.category.findMany.mockReset();
    tx.category.findMany.mockResolvedValue([{ id: 7, name: 'Préstamos' }]);
    tx.category.create.mockReset();

    transaction.mockImplementation((fn) => fn(tx));
  });

  it('refuses to change one installment of a payment made to the lender', async () => {
    txFindFirstLoanPayment.mockResolvedValueOnce({
      ...scheduledWalletPayment,
      status: 'PAID',
      lender_payment_id: 40,
    });

    await expect(
      updateLoanPaymentForOwner(22, ownerFilter, { action: 'MARK_SCHEDULED' }),
    ).rejects.toThrow('es parte de un pago');

    expect(txUpdateWallet).not.toHaveBeenCalled();
    expect(txUpdateLoanPayment).not.toHaveBeenCalled();
  });

  it('marks wallet-paid payments paid with an explicit action and generated expense', async () => {
    findFirstWallet.mockResolvedValueOnce({ id: 10, type: 'DEBIT_CARD' });
    txFindFirstLoanPayment.mockResolvedValueOnce(scheduledWalletPayment);
    txFindFirstWallet.mockResolvedValueOnce({
      id: 10,
      amount: '500',
      type: 'DEBIT_CARD',
    });
    txUpdateLoanPayment.mockResolvedValueOnce({
      ...scheduledWalletPayment,
      status: 'PAID',
      paid_at: parseCalendarDate('2026-06-10'),
      source_wallet: { name: 'BBVA' },
    });
    txFindManyLoanPayment.mockResolvedValueOnce([{ status: 'PAID' }]);
    resolveOrCreateFortnight.mockResolvedValueOnce({ id: 90 });
    tx.category.findFirst.mockResolvedValueOnce({ id: 7 });
    createExpenseInTransaction.mockResolvedValueOnce({ id: 321 });

    const payment = await updateLoanPaymentForOwner(22, ownerFilter, {
      action: 'MARK_PAID',
      paidAt: '2026-06-10',
      sourceWalletId: 10,
    });

    expect(payment).toMatchObject({
      id: 22,
      status: 'PAID',
      paidAt: '2026-06-10',
      sourceWalletId: 10,
      linkedExpenseId: 321,
    });
    expect(createExpenseInTransaction).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        paymentDate: '2026-06-10',
        walletId: 10,
        loanPaymentId: 22,
      }),
    );
    expect(txUpdateLoan).toHaveBeenCalledWith({
      where: { id: 5 },
      data: { status: 'PAID_OFF' },
    });
  });

  it('undoes paid wallet payments by deleting the generated expense and reversing wallet balance', async () => {
    txFindFirstLoanPayment.mockResolvedValueOnce({
      ...scheduledWalletPayment,
      status: 'PAID',
      paid_at: parseCalendarDate('2026-06-10'),
      linked_expense: {
        id: 300,
        wallet_id: 10,
        amount: '150',
        is_paid: true,
        wallet: { type: 'DEBIT_CARD' },
      },
    });
    txUpdateLoanPayment.mockResolvedValueOnce({
      ...scheduledWalletPayment,
      status: 'SCHEDULED',
      paid_at: null,
      source_wallet: { name: 'BBVA' },
      linked_expense: null,
    });
    txFindManyLoanPayment.mockResolvedValueOnce([
      { status: 'SCHEDULED' },
      { status: 'SKIPPED' },
    ]);

    const payment = await updateLoanPaymentForOwner(22, ownerFilter, {
      action: 'MARK_SCHEDULED',
    });

    expect(payment.status).toBe('SCHEDULED');
    expect(txUpdateWallet).toHaveBeenCalledWith({
      where: { id: 10 },
      data: { amount: { increment: 150 } },
    });
    expect(txDeleteExpense).toHaveBeenCalledWith({ where: { id: 300 } });
    expect(txUpdateLoan).toHaveBeenCalledWith({
      where: { id: 5 },
      data: { status: 'ACTIVE' },
    });
  });

  it('requires a wallet when paying a payroll deduction', async () => {
    txFindFirstLoanPayment.mockResolvedValueOnce({
      ...scheduledWalletPayment,
      source_wallet_id: null,
      loan: {
        ...scheduledWalletPayment.loan,
        payment_source: 'PAYROLL_DEDUCTION',
      },
    });

    await expect(
      updateLoanPaymentForOwner(22, ownerFilter, {
        action: 'MARK_PAID',
        paidAt: '2026-06-15',
      }),
    ).rejects.toThrow('Selecciona la billetera que paga el préstamo');
    expect(createExpenseInTransaction).not.toHaveBeenCalled();
  });

  it('marks payroll deduction payments as already paid without a wallet', async () => {
    txFindFirstLoanPayment.mockResolvedValueOnce({
      ...scheduledWalletPayment,
      source_wallet_id: null,
      loan: {
        ...scheduledWalletPayment.loan,
        payment_source: 'PAYROLL_DEDUCTION',
      },
    });
    txUpdateLoanPayment.mockResolvedValueOnce({
      ...scheduledWalletPayment,
      status: 'PAID',
      paid_at: parseCalendarDate('2026-06-15'),
      source_wallet_id: null,
      source_wallet: null,
      linked_expense: null,
    });
    txFindManyLoanPayment.mockResolvedValueOnce([{ status: 'PAID' }]);

    const payment = await updateLoanPaymentForOwner(22, ownerFilter, {
      action: 'MARK_PAID_EXTERNAL',
      paidAt: '2026-06-15',
    });

    expect(payment).toMatchObject({
      status: 'PAID',
      paidAt: '2026-06-15',
      sourceWalletId: null,
      linkedExpenseId: null,
    });
    expect(txFindFirstWallet).not.toHaveBeenCalled();
    expect(createExpenseInTransaction).not.toHaveBeenCalled();
    expect(txUpdateLoan).toHaveBeenCalledWith({
      where: { id: 5 },
      data: { status: 'PAID_OFF' },
    });
  });

  it('marks payroll deduction payments paid from an optional selected wallet', async () => {
    findFirstWallet.mockResolvedValueOnce({ id: 10, type: 'DEBIT_CARD' });
    txFindFirstLoanPayment.mockResolvedValueOnce({
      ...scheduledWalletPayment,
      source_wallet_id: null,
      loan: {
        ...scheduledWalletPayment.loan,
        payment_source: 'PAYROLL_DEDUCTION',
      },
    });
    txFindFirstWallet.mockResolvedValueOnce({
      id: 10,
      amount: '500',
      type: 'DEBIT_CARD',
    });
    txUpdateLoanPayment.mockResolvedValueOnce({
      ...scheduledWalletPayment,
      status: 'PAID',
      paid_at: parseCalendarDate('2026-06-15'),
      source_wallet_id: 10,
      source_wallet: { name: 'BBVA' },
      linked_expense: null,
    });
    txFindManyLoanPayment.mockResolvedValueOnce([{ status: 'PAID' }]);
    resolveOrCreateFortnight.mockResolvedValueOnce({ id: 90 });
    tx.category.findFirst.mockResolvedValueOnce({ id: 7 });
    createExpenseInTransaction.mockResolvedValueOnce({ id: 322 });

    const payment = await updateLoanPaymentForOwner(22, ownerFilter, {
      action: 'MARK_PAID',
      paidAt: '2026-06-15',
      sourceWalletId: 10,
    });

    expect(payment).toMatchObject({
      status: 'PAID',
      paidAt: '2026-06-15',
      sourceWalletId: 10,
      linkedExpenseId: 322,
    });
    expect(createExpenseInTransaction).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        paymentDate: '2026-06-15',
        walletId: 10,
        loanPaymentId: 22,
      }),
    );
    expect(txUpdateLoanPayment).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ source_wallet_id: 10 }),
      }),
    );
  });

  it('rejects wallet-paid actions when the source wallet lacks funds', async () => {
    findFirstWallet.mockResolvedValueOnce({ id: 10, type: 'DEBIT_CARD' });
    txFindFirstLoanPayment.mockResolvedValueOnce(scheduledWalletPayment);
    txFindFirstWallet.mockResolvedValueOnce({
      id: 10,
      amount: '25',
      type: 'DEBIT_CARD',
    });

    await expect(
      updateLoanPaymentForOwner(22, ownerFilter, {
        action: 'MARK_PAID',
        paidAt: '2026-06-10',
        sourceWalletId: 10,
      }),
    ).rejects.toThrow('Saldo insuficiente');

    expect(txUpdateLoanPayment).not.toHaveBeenCalled();
    expect(createExpenseInTransaction).not.toHaveBeenCalled();
  });

  it('marks wallet-loan payments as externally paid without debiting or creating an expense', async () => {
    txFindFirstLoanPayment.mockResolvedValueOnce(scheduledWalletPayment);
    txUpdateLoanPayment.mockResolvedValueOnce({
      ...scheduledWalletPayment,
      status: 'PAID',
      paid_at: parseCalendarDate('2026-05-15'),
      source_wallet_id: null,
      source_wallet: null,
      linked_expense: null,
    });
    txFindManyLoanPayment.mockResolvedValueOnce([
      { status: 'PAID' },
      { status: 'SCHEDULED' },
    ]);

    const payment = await updateLoanPaymentForOwner(22, ownerFilter, {
      action: 'MARK_PAID_EXTERNAL',
      paidAt: '2026-05-15',
      // Ignored on purpose — historical payments must not move cash.
      sourceWalletId: 10,
      note: 'Pagado en Mercado Libre',
    });

    expect(payment).toMatchObject({
      id: 22,
      status: 'PAID',
      paidAt: '2026-05-15',
      sourceWalletId: null,
      linkedExpenseId: null,
    });
    expect(findFirstWallet).not.toHaveBeenCalled();
    expect(txFindFirstWallet).not.toHaveBeenCalled();
    expect(txUpdateWallet).not.toHaveBeenCalled();
    expect(createExpenseInTransaction).not.toHaveBeenCalled();
    expect(txUpdateLoanPayment).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'PAID',
          source_wallet_id: null,
          note: 'Pagado en Mercado Libre',
        }),
      }),
    );
    expect(txUpdateLoan).toHaveBeenCalledWith({
      where: { id: 5 },
      data: { status: 'ACTIVE' },
    });
  });

  it('keeps SKIP as skipped (not paid) and does not move wallet cash', async () => {
    txFindFirstLoanPayment.mockResolvedValueOnce(scheduledWalletPayment);
    txUpdateLoanPayment.mockResolvedValueOnce({
      ...scheduledWalletPayment,
      status: 'SKIPPED',
      paid_at: null,
      source_wallet: { name: 'BBVA' },
      linked_expense: null,
    });
    txFindManyLoanPayment.mockResolvedValueOnce([
      { status: 'SKIPPED' },
      { status: 'SCHEDULED' },
    ]);

    const payment = await updateLoanPaymentForOwner(22, ownerFilter, {
      action: 'SKIP',
    });

    expect(payment.status).toBe('SKIPPED');
    expect(payment.paidAt).toBeNull();
    expect(txFindFirstWallet).not.toHaveBeenCalled();
    expect(txUpdateWallet).not.toHaveBeenCalled();
    expect(createExpenseInTransaction).not.toHaveBeenCalled();
    expect(txUpdateLoanPayment).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'SKIPPED',
          paid_at: null,
        }),
      }),
    );
    expect(txUpdateLoan).toHaveBeenCalledWith({
      where: { id: 5 },
      data: { status: 'ACTIVE' },
    });
  });

  it('undoes externally paid payments without changing wallet balances', async () => {
    txFindFirstLoanPayment.mockResolvedValueOnce({
      ...scheduledWalletPayment,
      status: 'PAID',
      paid_at: parseCalendarDate('2026-05-15'),
      source_wallet_id: null,
      linked_expense: null,
    });
    txUpdateLoanPayment.mockResolvedValueOnce({
      ...scheduledWalletPayment,
      status: 'SCHEDULED',
      paid_at: null,
      source_wallet_id: null,
      source_wallet: null,
      linked_expense: null,
    });
    txFindManyLoanPayment.mockResolvedValueOnce([{ status: 'SCHEDULED' }]);

    const payment = await updateLoanPaymentForOwner(22, ownerFilter, {
      action: 'MARK_SCHEDULED',
    });

    expect(payment.status).toBe('SCHEDULED');
    expect(txUpdateWallet).not.toHaveBeenCalled();
    expect(txDeleteExpense).not.toHaveBeenCalled();
    expect(createExpenseInTransaction).not.toHaveBeenCalled();
  });
});

describe('batchUpdateLoanPaymentsForOwner', () => {
  const secondScheduledPayment = {
    ...scheduledWalletPayment,
    id: 23,
    sequence: 2,
    due_date: parseCalendarDate('2026-06-25'),
  };

  beforeEach(() => {
    findFirstWallet.mockReset();
    findManyLoanPayment.mockReset();
    transaction.mockReset();
    txFindFirstLoanPayment.mockReset();
    txUpdateLoanPayment.mockReset();
    txFindManyLoanPayment.mockReset();
    txFindFirstWallet.mockReset();
    txUpdateWallet.mockReset();
    txUpdateLoan.mockReset();
    txDeleteExpense.mockReset();
    resolveOrCreateFortnight.mockReset();
    createExpenseInTransaction.mockReset();
    tx.category.findFirst.mockReset();
    tx.category.findMany.mockReset();
    tx.category.findMany.mockResolvedValue([{ id: 7, name: 'Préstamos' }]);
    tx.category.create.mockReset();

    transaction.mockImplementation((fn) => fn(tx));
  });

  it('marks multiple wallet payments paid from an alternate wallet in one batch', async () => {
    findFirstWallet.mockResolvedValueOnce({ id: 11, type: 'CASH' });
    findManyLoanPayment.mockResolvedValueOnce([
      scheduledWalletPayment,
      secondScheduledPayment,
    ]);
    findFirstWallet.mockResolvedValueOnce({
      id: 11,
      amount: '1000',
      type: 'CASH',
    });

    txUpdateLoanPayment
      .mockResolvedValueOnce({
        ...scheduledWalletPayment,
        status: 'PAID',
        paid_at: parseCalendarDate('2026-06-10'),
        source_wallet: { name: 'Efectivo' },
      })
      .mockResolvedValueOnce({
        ...secondScheduledPayment,
        status: 'PAID',
        paid_at: parseCalendarDate('2026-06-10'),
        source_wallet: { name: 'Efectivo' },
      });
    txFindFirstWallet
      .mockResolvedValueOnce({ id: 11, amount: '1000', type: 'CASH' })
      .mockResolvedValueOnce({ id: 11, amount: '850', type: 'CASH' });
    txFindManyLoanPayment
      .mockResolvedValueOnce([{ status: 'PAID' }])
      .mockResolvedValueOnce([{ status: 'PAID' }, { status: 'PAID' }]);
    resolveOrCreateFortnight.mockResolvedValue({ id: 90 });
    tx.category.findFirst.mockResolvedValue({ id: 7 });
    createExpenseInTransaction.mockResolvedValue({ id: 301 });

    const payments = await batchUpdateLoanPaymentsForOwner(ownerFilter, {
      paymentIds: [22, 23],
      action: 'MARK_PAID',
      paidAt: '2026-06-10',
      sourceWalletId: 11,
    });

    expect(payments).toHaveLength(2);
    expect(findManyLoanPayment).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: { in: [22, 23] },
        }),
      }),
    );
    expect(txUpdateLoanPayment).toHaveBeenCalledTimes(2);
    expect(createExpenseInTransaction).toHaveBeenCalledTimes(2);
  });

  it('marks multiple payments as externally paid without wallet movement', async () => {
    findManyLoanPayment.mockResolvedValueOnce([
      scheduledWalletPayment,
      secondScheduledPayment,
    ]);

    txUpdateLoanPayment
      .mockResolvedValueOnce({
        ...scheduledWalletPayment,
        status: 'PAID',
        paid_at: parseCalendarDate('2026-06-10'),
        source_wallet_id: null,
        source_wallet: null,
      })
      .mockResolvedValueOnce({
        ...secondScheduledPayment,
        status: 'PAID',
        paid_at: parseCalendarDate('2026-06-10'),
        source_wallet_id: null,
        source_wallet: null,
      });
    txFindManyLoanPayment
      .mockResolvedValueOnce([{ status: 'PAID' }])
      .mockResolvedValueOnce([{ status: 'PAID' }, { status: 'PAID' }]);

    const payments = await batchUpdateLoanPaymentsForOwner(ownerFilter, {
      paymentIds: [22, 23],
      action: 'MARK_PAID_EXTERNAL',
      paidAt: '2026-06-10',
    });

    expect(payments).toHaveLength(2);
    expect(findFirstWallet).not.toHaveBeenCalled();
    expect(txUpdateWallet).not.toHaveBeenCalled();
    expect(createExpenseInTransaction).not.toHaveBeenCalled();
  });

  it('rejects the batch when wallet balance is insufficient for the total', async () => {
    findFirstWallet.mockResolvedValueOnce({ id: 11, type: 'CASH' });
    findManyLoanPayment.mockResolvedValueOnce([
      scheduledWalletPayment,
      secondScheduledPayment,
    ]);
    findFirstWallet.mockResolvedValueOnce({
      id: 11,
      amount: '200',
      type: 'CASH',
    });

    await expect(
      batchUpdateLoanPaymentsForOwner(ownerFilter, {
        paymentIds: [22, 23],
        action: 'MARK_PAID',
        sourceWalletId: 11,
      }),
    ).rejects.toThrow('Saldo insuficiente');

    expect(transaction).not.toHaveBeenCalled();
  });

  it('checks the balance of each wallet when every loan pays from its own', async () => {
    findManyLoanPayment.mockResolvedValueOnce([
      scheduledWalletPayment,
      { ...secondScheduledPayment, source_wallet_id: 12 },
    ]);
    findFirstWallet
      .mockResolvedValueOnce({ id: 10, name: 'BBVA', amount: '5000', type: 'DEBIT_CARD' })
      .mockResolvedValueOnce({ id: 12, name: 'Efectivo', amount: '1', type: 'CASH' });

    await expect(
      batchUpdateLoanPaymentsForOwner(ownerFilter, {
        paymentIds: [22, 23],
        action: 'MARK_PAID',
      }),
    ).rejects.toThrow('Saldo insuficiente');

    expect(findFirstWallet).toHaveBeenCalledTimes(2);
    expect(transaction).not.toHaveBeenCalled();
  });
});

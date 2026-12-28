import { describe, expect, it } from 'vitest';
import {
  buildMonthOutstandingSnapshot,
  loanRemainingAtAsOf,
} from '@/lib/finance/liquidity-outstanding-debt';
import type { LoanPaymentSnapshot } from '@/lib/finance/liquidity-outstanding-debt';

describe('loanRemainingAtAsOf', () => {
  const payments: LoanPaymentSnapshot[] = [
    {
      loan_id: 1,
      loan_name: 'Fonacot',
      lender: 'FONACOT',
      payment_source: 'PAYROLL_DEDUCTION',
      amount: 1000,
      due_date: new Date(Date.UTC(2026, 3, 16)),
      paid_at: null,
      status: 'SCHEDULED',
    },
    {
      loan_id: 1,
      loan_name: 'Fonacot',
      lender: 'FONACOT',
      payment_source: 'PAYROLL_DEDUCTION',
      amount: 1000,
      due_date: new Date(Date.UTC(2026, 9, 16)),
      paid_at: null,
      status: 'SCHEDULED',
    },
  ];

  it('counts all unpaid cuotas as of a past month-end', () => {
    expect(loanRemainingAtAsOf(payments, '2026-06-30')).toBe(2000);
  });

  it('drops cuotas paid before the as-of date', () => {
    const paidFirst: LoanPaymentSnapshot[] = [
      { ...payments[0]!, status: 'PAID', paid_at: new Date(Date.UTC(2026, 3, 16)) },
      payments[1]!,
    ];
    expect(loanRemainingAtAsOf(paidFirst, '2026-06-30')).toBe(1000);
  });
});

describe('buildMonthOutstandingSnapshot', () => {
  it('combines card balances and loan remaining at month-end', () => {
    const snapshot = buildMonthOutstandingSnapshot({
      monthKey: '2026-06',
      todayYmd: '2026-08-22',
      wallets: [
        { id: 1, name: 'Visa', type: 'CREDIT_CARD', amount: 5000 },
        { id: 2, name: 'Tienda departamental', type: 'DEPARTMENT_STORE_CARD', amount: 2000 },
      ],
      movementsByWalletId: new Map([
        [1, [{ id: 1, kind: 'expense', date: '2026-07-01', direction: 'out', amount: 500, description: 'x', category: null, categoryIcon: null, fortnightYear: null, fortnightMonth: null, fortnightPeriod: null }]],
        [2, []],
      ]),
      loanPayments: [
        {
          loan_id: 3,
          loan_name: 'Fonacot',
          lender: 'FONACOT',
          payment_source: 'PAYROLL_DEDUCTION',
          amount: 1250,
          due_date: new Date(Date.UTC(2026, 9, 16)),
          paid_at: null,
          status: 'SCHEDULED',
        },
      ],
      cardPaymentsByMonth: new Map(),
      loanPaymentsByMonth: new Map(),
    });

    expect(snapshot.outstanding_debt_total).toBeGreaterThan(2000);
    expect(snapshot.debt_items.some((item) => item.kind === 'loan')).toBe(true);
    expect(snapshot.debt_items.some((item) => item.kind === 'card')).toBe(true);
  });

  const december = {
    monthKey: '2026-12',
    todayYmd: '2026-12-28',
    wallets: [
      { id: 1, name: 'Visa', type: 'CREDIT_CARD', amount: 5000 },
      { id: 2, name: 'Tienda', type: 'DEPARTMENT_STORE_CARD', amount: 0 },
    ],
    movementsByWalletId: new Map(),
    loanPayments: [
      {
        loan_id: 3,
        loan_name: 'Moto',
        lender: 'Banco',
        payment_source: 'WALLET',
        amount: 700,
        due_date: new Date(Date.UTC(2026, 11, 5)),
        paid_at: new Date(Date.UTC(2026, 11, 5, 18)),
        status: 'PAID',
      },
    ],
    cardPaymentsByMonth: new Map([['2026-12', new Map([[1, 100], [2, 250]])]]),
    loanPaymentsByMonth: new Map([['2026-12', new Map([[3, 700]])]]),
  };

  it('adds what is still due this month to what was already paid', () => {
    const snapshot = buildMonthOutstandingSnapshot({
      ...december,
      pendingCards: new Map([[1, { amount: 660, due_date: '2026-12-21' }]]),
    });
    expect(snapshot.payments_due_total).toBe(1710);
    expect(snapshot.debt_items.find((item) => item.title === 'Visa')).toMatchObject({
      payment_amount: 760,
      due_date: '2026-12-21',
    });
  });

  it('keeps a debt paid off this month in the payments, with nothing owed', () => {
    const { debt_items, payments_due_total, outstanding_debt_total } =
      buildMonthOutstandingSnapshot(december);
    expect(debt_items.map((item) => [item.title, item.amount, item.payment_amount])).toEqual([
      ['Visa', 5000, 100],
      ['Moto', 0, 700],
      ['Tienda', 0, 250],
    ]);
    expect(payments_due_total).toBe(1050);
    expect(outstanding_debt_total).toBe(5000);
  });
});

import { describe, expect, it } from 'vitest';
import {
  parseStoredLoanPayoffs,
  planLenderPayoff,
  summarizeStoredPayoffs,
} from '@/lib/finance/lender-payoff';
import type { LoanListItem, LoanPaymentListItem } from '@/types/loans';

const payment = (
  id: number,
  dueDate: string,
  status: LoanPaymentListItem['status'] = 'SCHEDULED',
  amount = 100,
) => ({ id, sequence: id, dueDate, amount, status, sourceWalletId: 7 }) as LoanPaymentListItem;

const loan = (
  id: number,
  payments: LoanPaymentListItem[],
  status: LoanListItem['status'] = 'ACTIVE',
) => ({ id, name: `Préstamo ${id}`, status, payments }) as LoanListItem;

const fridge = loan(1, [
  payment(13, '2027-03-10'),
  payment(11, '2027-01-10', 'PAID'),
  payment(12, '2027-02-10', 'SKIPPED'),
]);

describe('planLenderPayoff', () => {
  it('pays the first open installment and closes the others', () => {
    const plan = planLenderPayoff([fridge], [{ loanId: 1, amount: 150 }]);

    expect(plan).toMatchObject({ amount: 150, previousRemaining: 200 });
    expect(plan.payoffs[0]).toMatchObject({
      settled: { paymentId: 12, previousStatus: 'SKIPPED', previousAmount: 100 },
      closed: [{ paymentId: 13, previousStatus: 'SCHEDULED' }],
    });
  });

  it('keeps the amount of each loan when several are closed', () => {
    const desk = loan(2, [payment(21, '2027-01-10', 'SCHEDULED', 318.9)]);
    const plan = planLenderPayoff(
      [fridge, desk],
      [
        { loanId: 1, amount: 180.1 },
        { loanId: 2, amount: 300.2 },
      ],
    );

    expect(plan.amount).toBe(480.3);
    expect(plan.payoffs.map((row) => row.paidAmount)).toEqual([180.1, 300.2]);
    expect(summarizeStoredPayoffs(plan.payoffs)).toEqual({
      loanIds: [1, 2],
      installmentCount: 3,
      previousRemaining: 518.9,
      savedAmount: 38.6,
    });
  });

  it.each([
    ['no loans', [], 'al menos un préstamo'],
    ['zero', [{ loanId: 1, amount: 0 }], 'mayor a 0'],
    ['a loan from someone else', [{ loanId: 9, amount: 10 }], 'no es de este prestamista'],
    ['a repeated loan', [{ loanId: 1, amount: 10 }, { loanId: 1, amount: 10 }], 'repetido'],
    ['a paused loan', [{ loanId: 3, amount: 10 }], 'no está activo'],
    ['a loan with nothing left', [{ loanId: 4, amount: 10 }], 'ya no tiene cuotas'],
  ])('rejects %s', (_name, requests, message) => {
    const loans = [
      fridge,
      loan(3, [payment(31, '2027-01-10')], 'PAUSED'),
      loan(4, [payment(41, '2027-01-10', 'PAID')]),
    ];
    expect(() => planLenderPayoff(loans, requests)).toThrow(message);
  });
});

describe('stored payoffs', () => {
  it('reads back what was saved', () => {
    const { payoffs } = planLenderPayoff([fridge], [{ loanId: 1, amount: 150 }]);
    expect(parseStoredLoanPayoffs(JSON.parse(JSON.stringify({ payoffs })))).toEqual(payoffs);
  });

  it('ignores regular payments and broken rows', () => {
    expect(parseStoredLoanPayoffs(null)).toEqual([]);
    expect(parseStoredLoanPayoffs([{ paymentId: 1 }])).toEqual([]);
    expect(parseStoredLoanPayoffs({ payoffs: [null, { loanId: 1 }] })).toEqual([]);
    expect(summarizeStoredPayoffs([])).toBeNull();
  });

  it('shows a negative saving when the lender charged more', () => {
    const { payoffs } = planLenderPayoff([fridge], [{ loanId: 1, amount: 230 }]);
    expect(summarizeStoredPayoffs(payoffs)?.savedAmount).toBe(-30);
  });
});

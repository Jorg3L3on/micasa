import { describe, expect, it } from 'vitest';
import type { LenderPaymentListItem } from '@/types/lenders';
import type { LoanListItem, LoanPaymentListItem } from '@/types/loans';
import { buildLoanHistory } from './loan-payment-history';

const paid = (id: number, paidAt: string, over: Partial<LoanPaymentListItem> = {}) =>
  ({
    id,
    dueDate: paidAt,
    amount: 100,
    status: 'PAID',
    paidAt,
    sourceWalletId: 1,
    sourceWalletName: 'Débito casa',
    lenderPaymentId: null,
    ...over,
  }) as LoanPaymentListItem;

const loan = (id: number, payments: LoanPaymentListItem[], over: Partial<LoanListItem> = {}) =>
  ({ id, lenderId: 1, name: `Contrato ${id}`, paymentSource: 'WALLET', payments, ...over }) as LoanListItem;

const together = {
  id: 9,
  amount: 250,
  paidAt: '2026-12-10',
  sourceWalletName: 'Débito casa',
  installmentCount: 2,
  payoff: null,
} as LenderPaymentListItem;

const loans = [
  loan(1, [
    paid(1, '2026-11-10'),
    paid(3, '2026-12-10', { lenderPaymentId: 9 }),
    paid(5, '2027-01-10', { status: 'SCHEDULED', paidAt: null }),
  ]),
  loan(2, [paid(2, '2026-11-10'), paid(4, '2026-12-10', { lenderPaymentId: 9 })]),
];

describe('buildLoanHistory', () => {
  it('shows one entry per payment, newest first', () => {
    expect(
      buildLoanHistory(loans, [together]).map((row) => [row.paidAt, row.amount, row.rows.length]),
    ).toEqual([
      ['2026-12-10', 250, 2],
      ['2026-11-10', 200, 2],
    ]);
  });

  it('counts only its own part when looking at one loan', () => {
    const [last] = buildLoanHistory([loans[0]!], [together]);
    expect(last).toMatchObject({ amount: 100, lenderPaymentId: 9 });
  });

  it('marks what came out of the salary', () => {
    const [entry] = buildLoanHistory(
      [
        loan(3, [paid(6, '2026-12-14', { sourceWalletId: null, sourceWalletName: null })], {
          paymentSource: 'PAYROLL_DEDUCTION',
        }),
      ],
      [],
    );
    expect(entry).toMatchObject({ payroll: true, walletName: null });
  });

  it('is empty without payments', () => {
    expect(buildLoanHistory([loan(4, [])], [])).toEqual([]);
  });
});

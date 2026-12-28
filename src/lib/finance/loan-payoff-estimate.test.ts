import { describe, expect, it } from 'vitest';
import type { LoanListItem, LoanPaymentListItem } from '@/types/loans';
import {
  estimateLoanPayoff,
  getInstallmentRate,
  getLoanInterest,
  getPayoffOutcome,
} from './loan-payoff-estimate';

const loan = (over: Partial<Parameters<typeof estimateLoanPayoff>[0]> = {}) => ({
  principalAmount: 45000,
  paymentAmount: 2415.6,
  paymentCount: 24,
  remainingAmount: 38649.6,
  remainingPayments: 16,
  ...over,
});

describe('getInstallmentRate', () => {
  it('finds the rate that turns the installments into the principal', () => {
    const rate = getInstallmentRate(45000, 2415.6, 24);
    const value = (2415.6 * (1 - Math.pow(1 + rate, -24))) / rate;
    expect(value).toBeCloseTo(45000, 1);
  });

  it('is 0 without principal, without installments or without interest', () => {
    expect(getInstallmentRate(0, 100, 10)).toBe(0);
    expect(getInstallmentRate(1000, 0, 10)).toBe(0);
    expect(getInstallmentRate(1000, 100, 0)).toBe(0);
    expect(getInstallmentRate(1000, 100, 10)).toBe(0);
  });
});

describe('estimateLoanPayoff', () => {
  it('leaves out the interest of the months to come', () => {
    const estimate = estimateLoanPayoff(loan());
    expect(estimate.hasInterest).toBe(true);
    expect(estimate.payoff).toBeGreaterThan(30000);
    expect(estimate.payoff).toBeLessThan(38649.6);
    expect(estimate.payoff + estimate.savings).toBeCloseTo(38649.6, 2);
  });

  it('asks for everything left when no interest is registered', () => {
    expect(
      estimateLoanPayoff(loan({ principalAmount: 57974.4 })),
    ).toEqual({ remaining: 38649.6, payoff: 38649.6, savings: 0, hasInterest: false });
  });

  it('shrinks with a partial payment already made', () => {
    const full = estimateLoanPayoff(loan());
    const partial = estimateLoanPayoff(loan({ remainingAmount: 37649.6 }));
    expect(partial.payoff).toBeLessThan(full.payoff);
  });

  it('has nothing to save on a loan without open installments', () => {
    expect(
      estimateLoanPayoff(loan({ remainingAmount: 0, remainingPayments: 0 })).savings,
    ).toBe(0);
  });
});

const rows = (amounts: number[]) =>
  amounts.map((amount) => ({ amount }) as LoanPaymentListItem);

describe('getLoanInterest', () => {
  it('is what is paid minus what was lent', () => {
    const base = { principalAmount: 1000, paymentAmount: 110, paymentCount: 10 };
    expect(getLoanInterest(base)).toBe(100);
    expect(getLoanInterest({ ...base, principalAmount: 1100 })).toBe(0);
  });

  it('does not grow when a partial payment splits an installment', () => {
    const split = {
      principalAmount: 200,
      paymentAmount: 110,
      paymentCount: 3,
      payments: rows([110, 60, 50]),
    };
    expect(getLoanInterest(split)).toBe(20);
  });
});

describe('getPayoffOutcome', () => {
  const item = (id: number, lenderId: number, end: string, over = {}) =>
    ({
      id,
      lenderId,
      name: `Contrato ${id}`,
      paymentAmount: 100,
      frequency: 'MONTHLY',
      remainingAmount: 500,
      payments: [{ dueDate: end, status: 'SCHEDULED' }],
      ...over,
    }) as LoanListItem;
  const loans = [
    item(1, 1, '2028-04-15', { frequency: 'FORTNIGHTLY' }),
    item(2, 1, '2027-06-15'),
    item(3, 2, '2027-11-28'),
  ];

  it('says what was saved and what is left', () => {
    expect(getPayoffOutcome(loans, new Set([1]), 400)).toEqual({
      loanNames: ['Contrato 1'],
      paid: 400,
      saved: 100,
      monthlyLess: 200,
      remaining: 1000,
      endBefore: '2028-04-15',
      endAfter: '2027-11-28',
      lenderCleared: false,
    });
  });

  it('knows when nothing is owed to the lender', () => {
    expect(getPayoffOutcome(loans, new Set([1, 2]), 1000).lenderCleared).toBe(true);
    expect(getPayoffOutcome(loans, new Set([1, 2, 3]), 1600)).toMatchObject({
      endAfter: null,
      remaining: 0,
      saved: -100,
    });
  });
});

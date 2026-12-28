import { getLoanEndYmd } from '@/lib/finance/loan-list-summary';
import type { LoanListItem } from '@/types/loans';

const roundMoney = (value: number): number => Math.round(value * 100) / 100;

const MIN_RATE = 0.00001;
const MAX_RATE = 0.6;
const BISECTION_STEPS = 60;

const presentValue = (payment: number, rate: number, count: number): number =>
  (payment * (1 - Math.pow(1 + rate, -count))) / rate;

/**
 * Interest rate per installment implied by what was lent and what is paid.
 * 0 when the loan has no registered interest (paid total ≈ principal).
 */
export const getInstallmentRate = (
  principal: number,
  payment: number,
  count: number,
): number => {
  if (!(principal > 0) || !(payment > 0) || count <= 0) return 0;
  if (payment * count <= principal + 1) return 0;
  let low = MIN_RATE;
  let high = MAX_RATE;
  for (let step = 0; step < BISECTION_STEPS; step += 1) {
    const middle = (low + high) / 2;
    if (presentValue(payment, middle, count) > principal) low = middle;
    else high = middle;
  }
  return low;
};

/**
 * Installments agreed at the start. A partial payment splits one installment in
 * two rows, so the amounts say it better than the row count.
 */
const agreedInstallments = (
  loan: Pick<LoanListItem, 'paymentAmount' | 'paymentCount' | 'payments'>,
): number => {
  const rows = loan.payments ?? [];
  if (rows.length === 0 || !(loan.paymentAmount > 0)) return loan.paymentCount;
  const total = rows.reduce((sum, row) => sum + row.amount, 0);
  return Math.max(1, Math.round(total / loan.paymentAmount));
};

/** Interest agreed at the start: what is paid minus what was lent. */
export const getLoanInterest = (
  loan: Pick<
    LoanListItem,
    'principalAmount' | 'paymentAmount' | 'paymentCount' | 'payments'
  >,
): number => {
  const interest =
    loan.paymentAmount * agreedInstallments(loan) - loan.principalAmount;
  return interest > 1 ? roundMoney(interest) : 0;
};

export type LoanPayoffEstimate = {
  /** Still owed on the calendar. */
  remaining: number;
  /** Capital left without the interest of the months to come. */
  payoff: number;
  /** remaining − payoff, never negative. */
  savings: number;
  hasInterest: boolean;
};

/**
 * What it would cost to close the loan today. An estimate: the lender has the
 * exact figure, so the UI always says "cerca de".
 */
export const estimateLoanPayoff = (
  loan: Pick<
    LoanListItem,
    | 'principalAmount'
    | 'paymentAmount'
    | 'paymentCount'
    | 'remainingAmount'
    | 'remainingPayments'
    | 'payments'
  >,
): LoanPayoffEstimate => {
  const remaining = roundMoney(loan.remainingAmount);
  const rate = getInstallmentRate(
    loan.principalAmount,
    loan.paymentAmount,
    agreedInstallments(loan),
  );
  const open = loan.remainingPayments;
  if (rate === 0 || open === 0) {
    return { remaining, payoff: remaining, savings: 0, hasInterest: false };
  }
  // Scales the ideal calendar to what is really left (partial payments).
  const scale = remaining / (loan.paymentAmount * open);
  const payoff = Math.min(
    remaining,
    roundMoney(presentValue(loan.paymentAmount, rate, open) * scale),
  );
  return {
    remaining,
    payoff,
    savings: roundMoney(remaining - payoff),
    hasInterest: true,
  };
};

const PAYMENTS_PER_MONTH = { WEEKLY: 4, FORTNIGHTLY: 2, MONTHLY: 1 } as const;

export type PayoffOutcome = {
  loanNames: string[];
  paid: number;
  /** Negative when the lender charged more than what was left. */
  saved: number;
  /** What is no longer paid every month. */
  monthlyLess: number;
  remaining: number;
  endBefore: string | null;
  endAfter: string | null;
  lenderCleared: boolean;
};

const latestEnd = (loans: readonly LoanListItem[]): string | null =>
  loans.reduce<string | null>((latest, loan) => {
    const end = getLoanEndYmd(loan);
    return end && (!latest || end > latest) ? end : latest;
  }, null);

/** What changes for the person after closing `closedIds`, from the loans before it. */
export const getPayoffOutcome = (
  activeLoans: readonly LoanListItem[],
  closedIds: ReadonlySet<number>,
  paid: number,
): PayoffOutcome => {
  const closed = activeLoans.filter((loan) => closedIds.has(loan.id));
  const left = activeLoans.filter((loan) => !closedIds.has(loan.id));
  const sum = (rows: readonly LoanListItem[], pick: (loan: LoanListItem) => number) =>
    roundMoney(rows.reduce((total, loan) => total + pick(loan), 0));
  const lenderIds = new Set(closed.map((loan) => loan.lenderId));
  return {
    loanNames: closed.map((loan) => loan.name),
    paid,
    saved: roundMoney(sum(closed, (loan) => loan.remainingAmount) - paid),
    monthlyLess: sum(
      closed,
      (loan) => loan.paymentAmount * PAYMENTS_PER_MONTH[loan.frequency],
    ),
    remaining: sum(left, (loan) => loan.remainingAmount),
    endBefore: latestEnd(activeLoans),
    endAfter: latestEnd(left),
    lenderCleared: !left.some((loan) => lenderIds.has(loan.lenderId)),
  };
};

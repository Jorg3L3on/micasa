import { DomainError } from '@/lib/finance/domain-error';
import type { LoanListItem, LoanPaymentListItem } from '@/types/loans';

const roundMoney = (value: number): number => Math.round(value * 100) / 100;

export type LoanPayoffRequest = { loanId: number; amount: number };

type OpenStatus = 'SCHEDULED' | 'SKIPPED';

/** An installment as it was before the payoff, so undo restores it exactly. */
export type StoredPayoffInstallment = {
  paymentId: number;
  previousAmount: number;
  previousStatus: OpenStatus;
  previousSourceWalletId: number | null;
};

export type StoredLoanPayoff = {
  loanId: number;
  /** What was still owed on the calendar. */
  previousRemaining: number;
  /** What was actually paid to close it. */
  paidAmount: number;
  /** First open installment: becomes the one payment, for `paidAmount`. */
  settled: StoredPayoffInstallment;
  /** Every other open installment: closed without counting as paid. */
  closed: StoredPayoffInstallment[];
};

export type LenderPayoffPlan = {
  amount: number;
  previousRemaining: number;
  payoffs: StoredLoanPayoff[];
};

const isOpen = (
  payment: LoanPaymentListItem,
): payment is LoanPaymentListItem & { status: OpenStatus } =>
  payment.status === 'SCHEDULED' || payment.status === 'SKIPPED';

const toStored = (
  payment: LoanPaymentListItem & { status: OpenStatus },
): StoredPayoffInstallment => ({
  paymentId: payment.id,
  previousAmount: payment.amount,
  previousStatus: payment.status,
  previousSourceWalletId: payment.sourceWalletId,
});

/**
 * Closes whole loans for the amount the lender asks today. Only that amount
 * counts as paid: the rest of the calendar is closed, not marked paid at full
 * price. Payroll loans are allowed too.
 */
export const planLenderPayoff = (
  loans: readonly LoanListItem[],
  requests: readonly LoanPayoffRequest[],
): LenderPayoffPlan => {
  if (requests.length === 0) {
    throw new DomainError('VALIDATION', 'Elige al menos un préstamo para liquidar');
  }
  if (new Set(requests.map((row) => row.loanId)).size !== requests.length) {
    throw new DomainError('VALIDATION', 'Hay un préstamo repetido en la liquidación');
  }

  const payoffs = requests.map((request): StoredLoanPayoff => {
    const loan = loans.find((row) => row.id === request.loanId);
    if (!loan) {
      throw new DomainError('VALIDATION', 'Ese préstamo no es de este prestamista');
    }
    if (loan.status !== 'ACTIVE') {
      throw new DomainError('VALIDATION', `${loan.name} no está activo`);
    }
    const paidAmount = roundMoney(request.amount);
    if (!(paidAmount > 0)) {
      throw new DomainError('VALIDATION', 'El monto para liquidar debe ser mayor a 0');
    }
    const open = (loan.payments ?? [])
      .filter(isOpen)
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.sequence - b.sequence);
    const [first, ...rest] = open;
    if (!first) {
      throw new DomainError('VALIDATION', `${loan.name} ya no tiene cuotas por pagar`);
    }
    return {
      loanId: loan.id,
      previousRemaining: roundMoney(open.reduce((sum, row) => sum + row.amount, 0)),
      paidAmount,
      settled: toStored(first),
      closed: rest.map(toStored),
    };
  });

  return {
    amount: roundMoney(payoffs.reduce((sum, row) => sum + row.paidAmount, 0)),
    previousRemaining: roundMoney(
      payoffs.reduce((sum, row) => sum + row.previousRemaining, 0),
    ),
    payoffs,
  };
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value != null;

const readInstallment = (value: unknown): StoredPayoffInstallment | null => {
  if (!isRecord(value)) return null;
  const { paymentId, previousAmount, previousStatus, previousSourceWalletId } = value;
  if (typeof paymentId !== 'number' || typeof previousAmount !== 'number') return null;
  return {
    paymentId,
    previousAmount,
    previousStatus: previousStatus === 'SKIPPED' ? 'SKIPPED' : 'SCHEDULED',
    previousSourceWalletId:
      typeof previousSourceWalletId === 'number' ? previousSourceWalletId : null,
  };
};

/** Reads the payoffs saved in `LenderPayment.allocation`; empty for regular payments. */
export const parseStoredLoanPayoffs = (value: unknown): StoredLoanPayoff[] => {
  if (!isRecord(value) || !Array.isArray(value.payoffs)) return [];
  return value.payoffs.flatMap((row) => {
    if (!isRecord(row)) return [];
    const settled = readInstallment(row.settled);
    if (
      !settled ||
      typeof row.loanId !== 'number' ||
      typeof row.previousRemaining !== 'number' ||
      typeof row.paidAmount !== 'number'
    ) {
      return [];
    }
    return [
      {
        loanId: row.loanId,
        previousRemaining: row.previousRemaining,
        paidAmount: row.paidAmount,
        settled,
        closed: Array.isArray(row.closed)
          ? row.closed.flatMap((item) => readInstallment(item) ?? [])
          : [],
      },
    ];
  });
};

export type LenderPayoffSummary = {
  loanIds: number[];
  /** Installments that no longer need to be paid, the settled one included. */
  installmentCount: number;
  previousRemaining: number;
  /** Negative when the lender charged more than what was left. */
  savedAmount: number;
};

export const summarizeStoredPayoffs = (
  payoffs: readonly StoredLoanPayoff[],
): LenderPayoffSummary | null => {
  if (payoffs.length === 0) return null;
  const previousRemaining = roundMoney(
    payoffs.reduce((sum, row) => sum + row.previousRemaining, 0),
  );
  const paid = payoffs.reduce((sum, row) => sum + row.paidAmount, 0);
  return {
    loanIds: payoffs.map((row) => row.loanId),
    installmentCount: payoffs.reduce((sum, row) => sum + 1 + row.closed.length, 0),
    previousRemaining,
    savedAmount: roundMoney(previousRemaining - paid),
  };
};

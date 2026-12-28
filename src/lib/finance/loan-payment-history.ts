import type { LenderPaymentListItem } from '@/types/lenders';
import type { LoanListItem, LoanPaymentListItem } from '@/types/loans';

export type LoanHistoryRow = { loan: LoanListItem; payment: LoanPaymentListItem };

export type LoanHistoryEntry = {
  key: string;
  paidAt: string;
  amount: number;
  walletName: string | null;
  payroll: boolean;
  rows: LoanHistoryRow[];
  /** Set when one payment to the lender covered these installments. */
  lenderPaymentId: number | null;
  payoff: LenderPaymentListItem['payoff'];
};

const roundMoney = (value: number): number => Math.round(value * 100) / 100;

const newestId = (entry: LoanHistoryEntry): number =>
  Math.max(...entry.rows.map((row) => row.payment.id));

/**
 * Payments already made, newest first. Installments paid together to the lender
 * are one entry; the ones paid one by one join by day and wallet.
 */
export const buildLoanHistory = (
  loans: readonly LoanListItem[],
  lenderPayments: readonly LenderPaymentListItem[],
): LoanHistoryEntry[] => {
  const payments = new Map(lenderPayments.map((row) => [row.id, row]));
  const entries = new Map<string, LoanHistoryEntry>();
  for (const loan of loans) {
    const payroll = loan.paymentSource === 'PAYROLL_DEDUCTION';
    for (const payment of loan.payments ?? []) {
      if (payment.status !== 'PAID') continue;
      const together = payment.lenderPaymentId;
      const paidAt = payment.paidAt ?? payment.dueDate;
      const key =
        together != null
          ? `lender:${together}`
          : `${paidAt}:${payment.sourceWalletId ?? (payroll ? 'nomina' : 'fuera')}`;
      const stored = together != null ? payments.get(together) : undefined;
      const entry = entries.get(key) ?? {
        key,
        paidAt: stored?.paidAt ?? paidAt,
        amount: 0,
        walletName: stored?.sourceWalletName ?? payment.sourceWalletName,
        payroll: payroll && payment.sourceWalletId == null && together == null,
        rows: [],
        lenderPaymentId: together,
        payoff: stored?.payoff ?? null,
      };
      entry.rows.push({ loan, payment });
      entry.amount = roundMoney(entry.amount + payment.amount);
      entries.set(key, entry);
    }
  }
  const covers = new Set(loans.map((loan) => loan.lenderId)).size === 1 && loans.length > 1;
  for (const entry of entries.values()) {
    const stored =
      entry.lenderPaymentId != null ? payments.get(entry.lenderPaymentId) : undefined;
    // The part that shortened the end of the loan is not on any installment.
    if (stored && (covers || stored.installmentCount === entry.rows.length)) {
      entry.amount = stored.amount;
    }
  }
  return [...entries.values()].sort(
    (a, b) => b.paidAt.localeCompare(a.paidAt) || newestId(b) - newestId(a),
  );
};

'use client';

import { createContext, useContext, useState } from 'react';
import type { PayoffOutcome } from '@/lib/finance/loan-payoff-estimate';
import type { IncomeTemplateListItem, PaymentMethodOption } from '@/types/catalog';
import type { FinanceContextType } from '@/types/finance-context';
import type { LenderListItem } from '@/types/lenders';
import type { LoanListItem } from '@/types/loans';

export type LoanConfirmAction = 'pause' | 'cancel' | 'delete';

/** Every dialog of Préstamos. Only one is on screen. */
export type LoanDialog =
  | { kind: 'create'; lenderId?: number }
  | { kind: 'lender' }
  | { kind: 'detail'; loanId: number }
  | { kind: 'installment'; loanId: number; paymentId: number }
  | { kind: 'edit'; loanId: number }
  | { kind: 'confirm'; action: LoanConfirmAction; loanId: number }
  | { kind: 'history'; lenderId: number | null; loanId?: number }
  | { kind: 'undo'; lenderId: number }
  | { kind: 'pay'; lenderId: number }
  | { kind: 'payoff'; lenderId: number; loanId?: number }
  | { kind: 'payoffDone'; lenderId: number; lenderPaymentId: number; outcome: PayoffOutcome }
  | { kind: 'month'; external: boolean }
  | { kind: 'merge'; lenderId: number }
  | { kind: 'split'; lenderId: number };

export type LoanDialogData = {
  loans: LoanListItem[];
  lenders: LenderListItem[];
  wallets: PaymentMethodOption[];
  /** Cash and debit: the ones a loan can be paid from. */
  fundingWallets: PaymentMethodOption[];
  incomeTemplates: IncomeTemplateListItem[];
  context: FinanceContextType;
  todayYmd: string;
};

export type LoanDialogsApi = LoanDialogData & {
  /** Opens a dialog on top; "Volver" returns to the current one. */
  go: (dialog: LoanDialog) => void;
  /** Swaps the current dialog. */
  replace: (dialog: LoanDialog) => void;
  back: () => void;
  close: () => void;
  /** Closes with a message and loads the new figures. */
  finish: (message: string, then?: 'close' | 'back') => Promise<void>;
  refresh: () => Promise<void>;
  showChanges: (entity: { type: 'Loan' | 'Lender'; id: number; name: string }) => void;
  setBusy: (busy: boolean) => void;
};

const LoanDialogsContext = createContext<LoanDialogsApi | null>(null);

export const LoanDialogsProvider = LoanDialogsContext.Provider;

export const useLoanDialogs = (): LoanDialogsApi => {
  const api = useContext(LoanDialogsContext);
  if (!api) throw new Error('useLoanDialogs needs LoanDialogs');
  return api;
};

/** Runs one write at a time, blocks closing meanwhile and keeps its error. */
export const useDialogSubmit = () => {
  const { setBusy } = useLoanDialogs();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (work: () => Promise<void>) => {
    if (submitting) return;
    setSubmitting(true);
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : 'No se pudo guardar. Vuelve a intentar.',
      );
    } finally {
      setSubmitting(false);
      setBusy(false);
    }
  };

  return { submitting, error, submit };
};

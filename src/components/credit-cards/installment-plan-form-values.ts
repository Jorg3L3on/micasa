import type { CreditCardInstallmentPlanItem } from '@/types/catalog';
import { todayCalendarDate } from '@/lib/calendar-dates';
import { nextDueYmd } from '@/lib/fortnight-calendar';

export type InstallmentPlanFormValues = {
  name: string;
  installmentAmount: number;
  totalInstallments: string;
  paidInstallments: string;
  nextDueDate: string;
  alreadyInBalance: boolean;
  /** 0 means “use mensualidad × months”. */
  issuerRemainingBalance: number;
};

/** Create-mode defaults (empty name, 0 amount, 9 months, 0 paid). */
export const CREATE_INSTALLMENT_PLAN_FORM_DEFAULTS: Omit<
  InstallmentPlanFormValues,
  'nextDueDate'
> = {
  name: '',
  installmentAmount: 0,
  totalInstallments: '9',
  paidInstallments: '0',
  alreadyInBalance: true,
  issuerRemainingBalance: 0,
};

export const defaultNextDueDate = (
  dueDay: number | null | undefined,
): string => {
  const today = todayCalendarDate();
  if (dueDay == null || dueDay < 1) return today;
  return nextDueYmd(dueDay, today);
};

/**
 * Synchronous form values for create vs edit.
 * Call at mount (with a stable `key` on the dialog) so edit never paints create defaults.
 */
export const getInstallmentPlanFormValues = (
  plan: CreditCardInstallmentPlanItem | null | undefined,
  defaultDueDay?: number | null,
): InstallmentPlanFormValues => {
  if (plan) {
    const naiveRemaining =
      plan.installmentAmount * plan.remainingInstallments;
    const hasIssuerCents =
      Math.abs(plan.remainingBalance - naiveRemaining) > 0.009;
    return {
      name: plan.name,
      installmentAmount: plan.installmentAmount,
      totalInstallments: String(plan.totalInstallments),
      paidInstallments: String(plan.paidInstallments),
      nextDueDate: plan.nextDueDate ?? defaultNextDueDate(defaultDueDay),
      alreadyInBalance: plan.alreadyInCardBalance,
      issuerRemainingBalance: hasIssuerCents ? plan.remainingBalance : 0,
    };
  }

  return {
    ...CREATE_INSTALLMENT_PLAN_FORM_DEFAULTS,
    nextDueDate: defaultNextDueDate(defaultDueDay),
  };
};

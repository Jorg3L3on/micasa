import {
  formatCalendarDate,
  formatChartAxisMonth,
  parseCalendarDate,
  todayCalendarDate,
} from '@/lib/calendar-dates';
import { nextDueYmd } from '@/lib/fortnight-calendar';
import { allocateUnpaidInstallmentAmounts } from '@/lib/finance/credit-card-msi-period-due';

export type GeneratedInstallmentPlanPayment = {
  sequence: number;
  dueDate: Date;
  amount: number;
  status: 'SCHEDULED' | 'PAID';
};

function lastDayOfMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function addMonthsClamped(date: Date, months: number): Date {
  const [year, month, day] = formatCalendarDate(date).split('-').map(Number);
  const targetMonthIndex = month - 1 + months;
  const targetYear = year + Math.floor(targetMonthIndex / 12);
  const normalizedMonth = ((targetMonthIndex % 12) + 12) % 12 + 1;
  const clampedDay = Math.min(day, lastDayOfMonth(targetYear, normalizedMonth));
  return parseCalendarDate(
    `${targetYear}-${String(normalizedMonth).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`,
  );
}

/** Default first due date: card due_day in current or next month. */
export const defaultNextDueDateForCard = (
  dueDay: number,
  asOfYmd: string = todayCalendarDate(),
): string => nextDueYmd(dueDay, asOfYmd);

export const generateInstallmentPlanPayments = (input: {
  installmentAmount: number;
  totalInstallments: number;
  paidInstallments: number;
  nextDueDate: string;
  /** Issuer-stated sum of unpaid cuotas, when it is not mensualidad × months. */
  issuerRemainingBalance?: number | null;
}): GeneratedInstallmentPlanPayment[] => {
  const firstDue = parseCalendarDate(input.nextDueDate);
  const unpaidAmounts = allocateUnpaidInstallmentAmounts({
    installmentAmount: input.installmentAmount,
    unpaidCount: input.totalInstallments - input.paidInstallments,
    issuerRemainingBalance: input.issuerRemainingBalance,
  });

  return Array.from({ length: input.totalInstallments }, (_, index) => {
    const sequence = index + 1;
    const isPaid = sequence <= input.paidInstallments;
    const monthOffset = sequence - (input.paidInstallments + 1);
    const unpaidIndex = sequence - input.paidInstallments - 1;

    return {
      sequence,
      dueDate: addMonthsClamped(firstDue, monthOffset),
      amount: isPaid
        ? input.installmentAmount
        : (unpaidAmounts[unpaidIndex] ?? input.installmentAmount),
      status: isPaid ? 'PAID' : 'SCHEDULED',
    };
  });
};

export const formatPlanEndMonthLabel = (endDateYmd: string): string =>
  formatChartAxisMonth(endDateYmd.slice(0, 7));

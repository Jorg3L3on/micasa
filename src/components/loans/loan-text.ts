import {
  formatDayMonth,
  formatMonthPhrase,
  formatMonthShort,
} from '@/lib/calendar-dates';
import type { LenderPaymentListItem } from '@/types/lenders';
import type { LoanListItem } from '@/types/loans';
import type { UpcomingGroup } from '@/lib/finance/loans-overview';

/** Sentences shared by the Préstamos page and its dialogs. */

export const plural = (count: number, one: string, many: string): string =>
  `${count} ${count === 1 ? one : many}`;

export const contractCountText = (count: number): string =>
  plural(count, 'contrato', 'contratos');

/** "abril de 2028". Loans always say the year. */
export const monthYearLong = (ymdOrMonth: string): string => {
  const [year, month] = ymdOrMonth.split('-').map(Number);
  return `${formatMonthPhrase(month!)} de ${year}`;
};

export const percentText = (pct: number): string => `${Math.round(pct)} %`;

export const daysLeftText = (days: number): string =>
  days === 0 ? 'hoy' : `en ${plural(days, 'día', 'días')}`;

const YEAR_NEEDED_DAYS = 300;

/** "15 ene" for a coming payment; the year only when it is far away. */
export const nextDateText = (ymd: string, daysLeft: number): string => {
  if (daysLeft > YEAR_NEEDED_DAYS) return formatDayMonth(ymd);
  const [, month, day] = ymd.split('-').map(Number);
  return `${day} ${formatMonthShort(month!)}`;
};

/** "15 al 30 ene", or "Hasta el 14 feb" when the quincena starts the month before. */
export const upcomingGroupTitle = (group: UpcomingGroup): string => {
  if (group.kind === 'overdue') return 'Vencido';
  if (group.kind === 'current') return 'Esta quincena';
  const end = nextDateText(group.endYmd, 0);
  return group.startYmd.slice(0, 7) === group.endYmd.slice(0, 7)
    ? `${Number(group.startYmd.slice(8))} al ${end}`
    : `Hasta el ${end}`;
};

/** Where the money for these loans comes from, in one sentence. */
export const paymentSourceText = (loans: readonly LoanListItem[]): string => {
  const wallets = new Set(
    loans.flatMap((loan) =>
      loan.paymentSource === 'WALLET' && loan.sourceWalletName
        ? [loan.sourceWalletName]
        : [],
    ),
  );
  const payroll = loans.some((loan) => loan.paymentSource === 'PAYROLL_DEDUCTION');
  if (wallets.size === 0) {
    return payroll ? 'Se descuenta de tu nómina' : 'Sin billetera elegida';
  }
  const names = new Intl.ListFormat('es-MX').format(wallets);
  return payroll ? `Se paga con ${names} y tu nómina` : `Se paga con ${names}`;
};

export const undoPaymentText = (payment: LenderPaymentListItem): string =>
  payment.payoff
    ? `Deshacer liquidación del ${formatDayMonth(payment.paidAt)}`
    : `Deshacer pago del ${formatDayMonth(payment.paidAt)}`;

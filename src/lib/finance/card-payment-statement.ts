import { formatCalendarDate } from '@/lib/calendar-dates';
import { plannerAsOfForCardMonth } from '@/lib/finance/card-obligation-cycle';
import {
  paymentAppliesToStatementPeriod,
  resolveCreditCardStatementWindow,
  type CreditCardStatementWindow,
} from '@/lib/finance/card-statement-obligation';
import { dueDayFallsInFortnight, type CalendarFortnightRef } from '@/lib/fortnight-calendar';

export type CardPaymentRef = {
  paid_at: Date;
  /** Quincena of the expense the payment was registered with. Null when it has none. */
  quincena?: CalendarFortnightRef | null;
};

/** Prisma select for the quincena of a card payment. */
export const CARD_PAYMENT_QUINCENA_SELECT = {
  expense: { select: { fortnight: { select: { year: true, month: true, period: true } } } },
} as const;

/**
 * The one rule for which statement a card payment covers. Each payment covers one:
 * - registered in a quincena where the card is due: the statement due there, even
 *   when the day is before its cutoff or after the next one;
 * - otherwise, by its day: after the cutoff and up to the next one.
 */
export const cardPaymentCoversStatement = (
  payment: CardPaymentRef,
  window: CreditCardStatementWindow,
  cutoffDay: number,
  dueDay: number,
): boolean => {
  const { quincena } = payment;
  if (
    quincena != null &&
    dueDayFallsInFortnight(dueDay, quincena.year, quincena.month, quincena.period)
  ) {
    const own = resolveCreditCardStatementWindow(
      plannerAsOfForCardMonth({ year: quincena.year, month: quincena.month, cutoffDay, dueDay }),
      cutoffDay,
      dueDay,
    );
    return formatCalendarDate(own.statementEnd) === formatCalendarDate(window.statementEnd);
  }
  return paymentAppliesToStatementPeriod(
    payment.paid_at,
    window.statementEnd,
    window.statementDueDate,
    window.currentCycleEnd,
  );
};

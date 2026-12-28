import { formatCalendarDate, wallClockDay } from '@/lib/calendar-dates';
import { asOfForCardInFortnight } from '@/lib/finance/card-obligation-cycle';
import {
  paymentAppliesToStatementPeriod,
  resolveCreditCardStatementWindow,
  type CreditCardStatementWindow,
} from '@/lib/finance/card-statement-obligation';
import { getFortnightYmdBounds, type CalendarFortnightRef } from '@/lib/fortnight-calendar';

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
 * The statement due in a quincena, or null when the card is not due there.
 * `dueOnMonthEnd`: due on the last day of the month before, the first of the quincena.
 */
const statementDueInQuincena = (
  quincena: CalendarFortnightRef,
  cutoffDay: number,
  dueDay: number,
) => {
  const asOf = asOfForCardInFortnight(quincena, cutoffDay, dueDay);
  if (asOf == null) return null;
  const window = resolveCreditCardStatementWindow(asOf, cutoffDay, dueDay);
  return {
    window,
    dueOnMonthEnd:
      formatCalendarDate(window.statementDueDate) ===
      getFortnightYmdBounds(quincena.year, quincena.month, quincena.period).startYmd,
  };
};

/**
 * The one rule for which statement a card payment covers. Each payment covers one:
 * - registered in a quincena where the card is due: the statement due there, even
 *   when the day is before its cutoff or after the next one;
 * - otherwise, by its day: after the cutoff and up to the next one.
 *
 * Due on the last day of a month (1ª quincena of the next one), a payment made after
 * the next cutoff goes by its day. It is two weeks past the due date, so it is the new
 * statement paid early; and payments saved while Panel showed that statement in the
 * 1ª keep covering it.
 */
export const cardPaymentCoversStatement = (
  payment: CardPaymentRef,
  window: CreditCardStatementWindow,
  cutoffDay: number,
  dueDay: number,
): boolean => {
  const own = payment.quincena
    ? statementDueInQuincena(payment.quincena, cutoffDay, dueDay)
    : null;
  if (
    own != null &&
    !(own.dueOnMonthEnd && wallClockDay(payment.paid_at) > formatCalendarDate(own.window.currentCycleEnd))
  ) {
    return formatCalendarDate(own.window.statementEnd) === formatCalendarDate(window.statementEnd);
  }
  return paymentAppliesToStatementPeriod(
    payment.paid_at,
    window.statementEnd,
    window.statementDueDate,
    window.currentCycleEnd,
  );
};

/**
 * Last day a payment registered in this quincena still counts for the statement due
 * there, by the rule above. Null when every payment of the quincena does.
 */
export const lastPaymentDayOfQuincena = (
  quincena: CalendarFortnightRef,
  cutoffDay: number,
  dueDay: number,
): string | null => {
  const own = statementDueInQuincena(quincena, cutoffDay, dueDay);
  return own?.dueOnMonthEnd ? formatCalendarDate(own.window.currentCycleEnd) : null;
};

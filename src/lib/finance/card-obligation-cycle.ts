import { addCalendarDays, formatCalendarDate, parseCalendarDate } from '@/lib/calendar-dates';
import { resolveCreditCardStatementWindow } from '@/lib/finance/card-statement-obligation';
import { dueYmdInFortnight, type CalendarFortnightRef } from '@/lib/fortnight-calendar';

const clampDayToMonth = (year: number, month: number, day: number) =>
  Math.min(day, new Date(Date.UTC(year, month, 0)).getUTCDate());

const createCalendarDate = (year: number, month: number, day: number) =>
  parseCalendarDate(
    `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
  );

/**
 * asOf inside the statement that is due on `dueYmd` (a due date of the card). On a
 * shared corte/pago day, asOf on the cutoff would roll into the next statement.
 */
export const asOfForDueDate = (
  dueYmd: string,
  cutoffDay: number,
  dueDay: number,
): Date => {
  const [year, month, day] = dueYmd.split('-').map(Number);
  const onCutoff = dueDay <= cutoffDay && day === clampDayToMonth(year, month, cutoffDay);
  return parseCalendarDate(onCutoff ? addCalendarDays(dueYmd, -1) : dueYmd);
};

/** asOf for the statement due in this civil month. */
export const asOfForDueInMonth = (
  year: number,
  month: number,
  cutoffDay: number,
  dueDay: number,
): Date =>
  asOfForDueDate(
    formatCalendarDate(createCalendarDate(year, month, clampDayToMonth(year, month, dueDay))),
    cutoffDay,
    dueDay,
  );

/**
 * asOf for the statement due inside this quincena, or null when the card has no due
 * date there. By quincena and not by month: the last day of a month is already in
 * the 1ª of the next one.
 */
export const asOfForCardInFortnight = (
  { year, month, period }: CalendarFortnightRef,
  cutoffDay: number,
  dueDay: number,
): Date | null => {
  const dueYmd = dueYmdInFortnight(dueDay, year, month, period);
  return dueYmd == null ? null : asOfForDueDate(dueYmd, cutoffDay, dueDay);
};

/**
 * The corte is past due and statement/Liquidez have already moved to a later
 * open cycle. An old corte with no figure, or with nothing recorded on it, is a
 * gap the other surfaces do not show. Rows with a real amount, a recorded
 * payment or a declared $0 stay.
 */
export const isStalePastDueGap = (input: {
  statementDueDate: string;
  cutoffDay: number;
  dueDay: number;
  plannerStatus?: string | null;
  paymentsAppliedToStatement?: number;
  paymentsAppliedToFortnight?: number;
  nextDuePayment?: number;
  periodObligation?: { confidence?: string } | null;
  obligationAmountSource?: string;
  declaredZero?: boolean;
  today?: Date;
}): boolean => {
  if (input.cutoffDay <= 0 || input.dueDay <= 0) return false;
  const today = input.today ?? new Date();
  const todayYmd = formatCalendarDate(today);
  if (input.statementDueDate >= todayYmd) return false;
  const liveDue = formatCalendarDate(
    resolveCreditCardStatementWindow(today, input.cutoffDay, input.dueDay)
      .statementDueDate,
  );
  if (liveDue <= input.statementDueDate) return false;
  if ((input.paymentsAppliedToStatement ?? 0) > 0) return false;
  if ((input.paymentsAppliedToFortnight ?? 0) > 0) return false;
  if ((input.nextDuePayment ?? 0) > 0 && input.plannerStatus !== 'falta_dato') {
    return false;
  }
  return (
    input.periodObligation?.confidence === 'missing' ||
    input.plannerStatus === 'falta_dato' ||
    (input.plannerStatus === 'sin_cargo' &&
      input.obligationAmountSource === 'none' &&
      input.declaredZero !== true)
  );
};

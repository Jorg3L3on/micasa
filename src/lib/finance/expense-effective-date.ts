import { Prisma } from '@/generated/prisma/client';
import { APP_TIMEZONE, fromDatabaseTimestamp } from '@/lib/calendar-dates';
import { toDatabaseTimestamp } from '@/lib/database-timestamps';

/**
 * The day an expense belongs to: `payment_date`, or the moment it was created
 * when it has none.
 *
 * The two columns do not share an encoding. `payment_date` holds a real instant
 * and `created_at` holds the Mexico City wall clock, so `payment_date ?? created_at`
 * puts everything created from 00:00 to 05:59 on the previous day. The three forms
 * below (value, Prisma filter, SQL) must stay equivalent: lists use one and totals
 * another.
 */
export const expenseEffectiveDate = (expense: {
  payment_date: Date | string | null;
  created_at: Date | string;
}): Date =>
  expense.payment_date
    ? new Date(expense.payment_date)
    : fromDatabaseTimestamp(new Date(expense.created_at));

/** Prisma filter: effective date inside an inclusive range of real instants. */
export const whereExpenseEffectiveBetween = (from: Date, to: Date) =>
  ({
    OR: [
      { payment_date: { gte: from, lte: to } },
      {
        AND: [
          { payment_date: null },
          { created_at: { gte: toDatabaseTimestamp(from), lte: toDatabaseTimestamp(to) } },
        ],
      },
    ],
  }) satisfies Prisma.ExpenseWhereInput;

/** SQL expression over `"Expense" e`: the effective instant as a UTC `timestamp`. */
export const EXPENSE_EFFECTIVE_AT_SQL = Prisma.sql`COALESCE(e."payment_date", (e."created_at" AT TIME ZONE ${Prisma.raw(`'${APP_TIMEZONE}'`)}) AT TIME ZONE 'UTC')`;

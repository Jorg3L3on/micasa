import { formatCalendarDate, wallClockDay } from '@/lib/calendar-dates';
import prisma from '@/lib/prisma';
import { expenseEffectiveDate } from '@/lib/finance/expense-effective-date';
import { isCreditInstallmentExpense } from '@/lib/finance/expense-planning-scope';
import {
  isPastStatementWindow,
  resolveCreditCardStatementWindow,
  type CreditCardStatementWindow,
} from '@/lib/finance/card-statement-obligation';
import {
  CARD_PAYMENT_QUINCENA_SELECT,
  cardPaymentCoversStatement,
  type CardPaymentRef,
} from '@/lib/finance/card-payment-statement';
import type { OwnerFilter } from '@/lib/server/get-owner-context';

/**
 * Cuotas a statement asks for that are not among its charges. One reader for the
 * card page, Panel, planned payments and liquidity:
 * - registered: a purchase with cuota "n of N". Each month is its own expense, so
 *   a month nobody wrote down is projected from the last one that was.
 * - dated: the card's payment calendar and installment plans. They never create an
 *   expense, so they are always on top of the charges.
 */

export type RegisteredInstallmentRow = {
  wallet_id: number | null;
  description: string;
  amount: unknown;
  payment_date: Date | null;
  created_at: Date;
  credit_installment_current: number | null;
  credit_installment_total: number | null;
  /** Day it was marked as paid off. */
  installments_settled_at: Date | null;
};

export type DatedCuota = {
  walletId: number;
  amount: number;
  dueDate: string;
  /** Installment plan cuota; false for a payment calendar row. */
  isPlan: boolean;
  /** Card payment that covered it. Null while pending. */
  coveredBy: CardPaymentRef | null;
  /** Day its plan was marked as paid off while this cuota was pending. */
  settledOn: string | null;
};

export type StatementCuotas = {
  /** Registered purchases whose cuota of this statement has no expense yet. */
  projected: number;
  /** Calendar and plan cuotas, before payments. */
  dated: number;
  /** Part of `dated` that belongs to installment plans and is still pending. */
  pendingPlan: number;
  /** Earliest pending dated cuota. */
  firstPendingDue: string | null;
};

export const NO_STATEMENT_CUOTAS: StatementCuotas = {
  projected: 0,
  dated: 0,
  pendingPlan: 0,
  firstPendingDue: null,
};

/** Paid cuota expenses of the cards, whatever their date. */
export async function loadRegisteredInstallments(
  ownerFilter: OwnerFilter,
  cardIds: number[],
): Promise<RegisteredInstallmentRow[]> {
  if (cardIds.length === 0) return [];
  return prisma.expense.findMany({
    where: {
      ...ownerFilter,
      wallet_id: { in: cardIds },
      is_paid: true,
      credit_installment_current: { not: null },
      credit_installment_total: { not: null },
    },
    select: {
      wallet_id: true,
      description: true,
      amount: true,
      payment_date: true,
      created_at: true,
      credit_installment_current: true,
      credit_installment_total: true,
      installments_settled_at: true,
    },
  });
}

/** Pending cuotas, the ones a card payment covered and the ones of a plan marked as paid off. */
export async function loadDatedCuotas(
  ownerFilter: OwnerFilter,
  cardIds: number[],
): Promise<DatedCuota[]> {
  if (cardIds.length === 0) return [];
  const covered = { status: 'PAID', credit_card_payment_id: { not: null } } as const;
  const payment = {
    credit_card_payment: { select: { paid_at: true, ...CARD_PAYMENT_QUINCENA_SELECT } },
  } as const;
  const coveredBy = (row: {
    status: string;
    credit_card_payment?: {
      paid_at: Date;
      expense?: { fortnight: CardPaymentRef['quincena'] } | null;
    } | null;
  }): CardPaymentRef | null =>
    row.status === 'PAID' && row.credit_card_payment
      ? {
          paid_at: row.credit_card_payment.paid_at,
          quincena: row.credit_card_payment.expense?.fortnight ?? null,
        }
      : null;
  const [calendar, plans] = await Promise.all([
    prisma.creditCardScheduledPayment.findMany({
      where: {
        ...ownerFilter,
        credit_card_wallet_id: { in: cardIds },
        OR: [{ status: 'SCHEDULED' }, covered],
      },
      select: {
        credit_card_wallet_id: true,
        amount: true,
        due_date: true,
        status: true,
        ...payment,
      },
    }),
    prisma.creditCardInstallmentPlanPayment.findMany({
      where: {
        plan: { ...ownerFilter, credit_card_wallet_id: { in: cardIds } },
        OR: [
          { status: 'SCHEDULED', plan: { status: 'ACTIVE' } },
          covered,
          { status: 'PAID', settled_at: { not: null } },
        ],
      },
      select: {
        amount: true,
        due_date: true,
        status: true,
        settled_at: true,
        plan: { select: { credit_card_wallet_id: true } },
        ...payment,
      },
    }),
  ]);

  return [
    ...calendar.map((row) => ({
      walletId: row.credit_card_wallet_id,
      amount: Number(row.amount),
      dueDate: wallClockDay(row.due_date),
      isPlan: false,
      coveredBy: coveredBy(row),
      settledOn: null,
    })),
    ...plans.map((row) => ({
      walletId: row.plan.credit_card_wallet_id,
      amount: Number(row.amount),
      dueDate: formatCalendarDate(row.due_date),
      isPlan: true,
      coveredBy: coveredBy(row),
      settledOn: row.settled_at ? formatCalendarDate(row.settled_at) : null,
    })),
  ];
}

/** What tells one purchase from another. */
type InstallmentSeriesRow = Pick<
  RegisteredInstallmentRow,
  | 'description'
  | 'amount'
  | 'credit_installment_current'
  | 'credit_installment_total'
  | 'installments_settled_at'
>;

const zeroPadded = (value: number) => `0*${value}`;

/** Same purchase month after month. "Pantalla 1 de 6" and "Pantalla 2/6" are one series. */
const seriesKey = (row: InstallmentSeriesRow): string => {
  const total = row.credit_installment_total!;
  const ownNumber = new RegExp(
    `(^|\\D)${zeroPadded(row.credit_installment_current!)}\\s*(?:/|de)\\s*${zeroPadded(total)}(?!\\d)`,
    'gi',
  );
  const name = row.description
    .toLocaleLowerCase('es-MX')
    .replace(ownNumber, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  return [name, Number(row.amount).toFixed(2), total].join('|');
};

/**
 * Purchases that go on from today: the last registered cuota of each one, so it is
 * not counted twice. One marked as paid off is left out with all its cuotas.
 */
export const latestRegisteredCuotas = <T extends InstallmentSeriesRow>(rows: readonly T[]): T[] => {
  const newest = new Map<string, number>();
  const settled = new Set<string>();
  for (const row of rows) {
    if (!isCreditInstallmentExpense(row)) continue;
    const key = seriesKey(row);
    if (row.installments_settled_at) settled.add(key);
    newest.set(key, Math.max(newest.get(key) ?? 0, row.credit_installment_current!));
  }
  return rows.filter((row) => {
    if (!isCreditInstallmentExpense(row)) return false;
    const key = seriesKey(row);
    return !settled.has(key) && row.credit_installment_current === newest.get(key);
  });
};

/** Cutoff of the statement that bills a purchase made on this date. */
const billingCutoff = (date: Date, cutoffDay: number, dueDay: number): Date => {
  const window = resolveCreditCardStatementWindow(date, cutoffDay, dueDay);
  return formatCalendarDate(date) === formatCalendarDate(window.statementEnd)
    ? window.statementEnd
    : window.currentCycleEnd;
};

/** Marked as paid off, only the statements already past that day still ask for their cuotas. */
const stoppedBySettling = (settledOn: string | null, window: CreditCardStatementWindow): boolean =>
  settledOn != null && !isPastStatementWindow(window, settledOn);

const monthIndex = (date: Date) => date.getUTCFullYear() * 12 + date.getUTCMonth();

const sumProjectedInstallments = (
  rows: readonly RegisteredInstallmentRow[],
  walletId: number,
  window: CreditCardStatementWindow,
  cutoffDay: number,
  dueDay: number,
): number => {
  const target = monthIndex(window.statementEnd);
  const series = new Map<
    string,
    {
      amount: number;
      total: number;
      settledOn: string | null;
      cuotas: { number: number; month: number }[];
    }
  >();
  for (const row of rows) {
    if (row.wallet_id !== walletId || !isCreditInstallmentExpense(row)) continue;
    const key = seriesKey(row);
    const entry = series.get(key) ?? {
      amount: Number(row.amount),
      total: row.credit_installment_total!,
      settledOn: null,
      cuotas: [],
    };
    if (row.installments_settled_at) {
      entry.settledOn = formatCalendarDate(row.installments_settled_at);
    }
    entry.cuotas.push({
      number: row.credit_installment_current!,
      month: monthIndex(billingCutoff(expenseEffectiveDate(row), cutoffDay, dueDay)),
    });
    series.set(key, entry);
  }

  let sum = 0;
  for (const { amount, total, settledOn, cuotas } of series.values()) {
    if (stoppedBySettling(settledOn, window)) continue;
    // Already a charge of this statement.
    if (cuotas.some((cuota) => cuota.month === target)) continue;
    const last = cuotas
      .filter((cuota) => cuota.month < target)
      .sort((a, b) => b.month - a.month || b.number - a.number)[0];
    if (!last) continue;
    const expected = last.number + (target - last.month);
    if (expected > total) continue;
    // Written down one cycle early or late: that statement already asks for it.
    if (cuotas.some((cuota) => cuota.number === expected && Math.abs(cuota.month - target) === 1)) {
      continue;
    }
    sum += amount;
  }
  return sum;
};

/** Every cuota of one card that belongs to this statement and is not a charge of it. */
export const cuotasForStatement = ({
  registered,
  dated,
  walletId,
  window,
  cutoffDay,
  dueDay,
  hasStatementImport,
}: {
  registered: readonly RegisteredInstallmentRow[];
  dated: readonly DatedCuota[];
  walletId: number;
  window: CreditCardStatementWindow;
  cutoffDay: number;
  dueDay: number;
  /** An import of this statement already brings its purchase cuotas. */
  hasStatementImport: boolean;
}): StatementCuotas => {
  const cutoff = formatCalendarDate(window.statementEnd);
  const nextCutoff = formatCalendarDate(window.currentCycleEnd);
  const result = { ...NO_STATEMENT_CUOTAS };
  if (!hasStatementImport) {
    result.projected = sumProjectedInstallments(registered, walletId, window, cutoffDay, dueDay);
  }
  for (const cuota of dated) {
    if (cuota.walletId !== walletId) continue;
    // A covered cuota follows its payment, so the payment never lowers the charges.
    const belongs = cuota.coveredBy
      ? cardPaymentCoversStatement(cuota.coveredBy, window, cutoffDay, dueDay)
      : cuota.dueDate > cutoff && cuota.dueDate <= nextCutoff;
    if (!belongs || stoppedBySettling(cuota.settledOn, window)) continue;
    result.dated += cuota.amount;
    if (cuota.coveredBy) continue;
    if (cuota.isPlan && cuota.settledOn == null) result.pendingPlan += cuota.amount;
    if (result.firstPendingDue == null || cuota.dueDate < result.firstPendingDue) {
      result.firstPendingDue = cuota.dueDate;
    }
  }
  return result;
};

/**
 * Day to show for a statement that includes dated cuotas: the first pending one,
 * but never later than the due date of its charges.
 */
export const visibleDueDateWithCuotas = ({
  statementDueDate,
  firstPendingDue,
  hasCharges,
}: {
  statementDueDate: string;
  firstPendingDue: string | null;
  hasCharges: boolean;
}): string =>
  firstPendingDue == null || (hasCharges && firstPendingDue > statementDueDate)
    ? statementDueDate
    : firstPendingDue;

import { formatCalendarDate, parseCalendarDate, wallClockDay } from '@/lib/calendar-dates';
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
  | 'payment_date'
  | 'created_at'
  | 'credit_installment_current'
  | 'credit_installment_total'
  | 'installments_settled_at'
>;

const zeroPadded = (value: number) => `0*${value}`;

/** Same name, amount and months. "Pantalla 1 de 6" and "Pantalla 2/6" share it. */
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

const monthIndex = (date: Date) => date.getUTCFullYear() * 12 + date.getUTCMonth();

type RegisteredPurchase<T> = {
  rows: T[];
  numbers: Set<number>;
  /** Month its first cuota falls in, by its latest row that was on time. */
  startMonth: number;
  settledOn: string | null;
};

/**
 * Rows grouped by purchase. The same thing can be bought twice, so sharing name,
 * amount and months is not enough. A row goes to the purchase whose cuotas its
 * number and month continue (one month early or late is fine) and that does not have
 * the number yet: a purchase has each cuota once, so a repeated one is the same thing
 * bought again, even on the same day. When none fits:
 * - cuota 1, or a number every purchase already has, starts another purchase;
 * - any other number is a month written down late, of the newest purchase without it.
 *
 * A purchase marked as paid off does not take a cuota 1 dated after that day either.
 */
export const groupRegisteredPurchases = <T extends InstallmentSeriesRow>(
  rows: readonly T[],
): RegisteredPurchase<T>[] => {
  const dated = rows
    .filter((row) => isCreditInstallmentExpense(row))
    .map((row) => {
      const day = formatCalendarDate(expenseEffectiveDate(row));
      return {
        row,
        day,
        number: row.credit_installment_current!,
        startMonth: monthIndex(parseCalendarDate(day)) - row.credit_installment_current! + 1,
        settledOn: row.installments_settled_at
          ? formatCalendarDate(row.installments_settled_at)
          : null,
      };
    })
    .sort(
      (a, b) =>
        a.day.localeCompare(b.day) ||
        a.number - b.number ||
        Number(b.settledOn != null) - Number(a.settledOn != null),
    );

  const byKey = new Map<string, RegisteredPurchase<T>[]>();
  for (const { row, day, number, startMonth, settledOn } of dated) {
    const key = seriesKey(row);
    const purchases = byKey.get(key) ?? [];
    byKey.set(key, purchases);

    const boughtAgain = (purchase: RegisteredPurchase<T>) =>
      purchase.numbers.has(number) ||
      (purchase.settledOn != null && number === 1 && day > purchase.settledOn);
    const distance = (purchase: RegisteredPurchase<T>) =>
      Math.abs(purchase.startMonth - startMonth);

    const newestFirst = [...purchases].reverse();
    const target =
      newestFirst
        .filter((purchase) => distance(purchase) <= 1 && !boughtAgain(purchase))
        .sort((a, b) => distance(a) - distance(b))[0] ??
      (number > 1 ? newestFirst.find((purchase) => !purchase.numbers.has(number)) : undefined);

    if (target) {
      target.rows.push(row);
      target.numbers.add(number);
      if (distance(target) <= 1) target.startMonth = startMonth;
      target.settledOn ??= settledOn;
    } else {
      purchases.push({ rows: [row], numbers: new Set([number]), startMonth, settledOn });
    }
  }
  return [...byKey.values()].flat();
};

/**
 * Purchases that go on from today: the last registered cuota of each one, so it is
 * not counted twice. One marked as paid off is left out with all its cuotas.
 */
export const latestRegisteredCuotas = <T extends InstallmentSeriesRow>(rows: readonly T[]): T[] => {
  const latest = new Set<T>();
  for (const purchase of groupRegisteredPurchases(rows)) {
    if (purchase.settledOn != null) continue;
    const last = Math.max(...purchase.numbers);
    for (const row of purchase.rows) {
      if (row.credit_installment_current === last) latest.add(row);
    }
  }
  return rows.filter((row) => latest.has(row));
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

const sumProjectedInstallments = (
  rows: readonly RegisteredInstallmentRow[],
  walletId: number,
  window: CreditCardStatementWindow,
  cutoffDay: number,
  dueDay: number,
): number => {
  const target = monthIndex(window.statementEnd);
  const ofCard = rows.filter((row) => row.wallet_id === walletId);

  let sum = 0;
  for (const { rows: registered, settledOn } of groupRegisteredPurchases(ofCard)) {
    const total = registered[0]!.credit_installment_total!;
    const amount = Number(registered[0]!.amount);
    const cuotas = registered.map((row) => ({
      number: row.credit_installment_current!,
      month: monthIndex(billingCutoff(expenseEffectiveDate(row), cutoffDay, dueDay)),
    }));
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

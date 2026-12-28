import { DomainError } from '@/lib/finance/domain-error';
import { ownerMonthKey, requestMemo } from '@/lib/server/request-memo';
import { cache } from 'react';
import {
  calendarDayRange,
  formatCalendarDate,
  isInDateRange,
  parseCalendarDate,
  wallClockDay,
  wallClockDayRange,
} from '@/lib/calendar-dates';
import prisma from '@/lib/prisma';
import { PaymentMethodType, Prisma } from '@/generated/prisma/client';
import type { OwnerFilter } from '@/lib/server/get-owner-context';
import { resolveFortnightIdForDate } from '@/lib/finance/credit-card-payment-plan.service';
import {
  isStalePastDueGap,
  plannerAsOfForCardMonth,
} from '@/lib/finance/card-obligation-cycle';
import {
  BANK_CHARGES_ESTIMATE_KEY,
  statementFigureInput,
} from '@/lib/finance/card-period-obligation';
import {
  getCardPeriodObligation,
  panelSnapshotFromDueItem,
} from '@/lib/finance/card-period-surfaces';
import {
  selectActivePlannedOverride,
  toStoredPaymentPlanWrite,
} from '@/lib/finance/card-payment-plan-scope';
import { applyPlannerLayerToDueItems } from '@/lib/finance/card-planner-obligation.service';
import {
  buildCardStatementObligation,
  isPastStatementWindow,
  resolveStatementPayoff,
  paymentAppliesToStatementPeriod,
  resolveCreditCardStatementWindow,
  toDuePaymentItemFields,
  type CardObligationAmountSource,
  type ComputeNextDuePaymentInput,
  type CreditCardStatementWindow,
} from '@/lib/finance/card-statement-obligation';
import {
  cuotasForStatement,
  latestRegisteredCuotas,
  loadDatedCuotas,
  loadRegisteredInstallments,
  NO_STATEMENT_CUOTAS,
  visibleDueDateWithCuotas,
  type StatementCuotas,
} from '@/lib/finance/card-statement-cuotas';
import {
  EXPENSE_EFFECTIVE_AT_SQL,
  expenseEffectiveDate,
  whereExpenseEffectiveBetween,
} from '@/lib/finance/expense-effective-date';
import {
  getWalletAvailableCredit,
  isCreditWalletType,
} from '@/lib/finance/wallet-accounting';
import {
  dueDayFallsInFortnight,
  getCalendarFortnightRefForYmd,
  ymdFallsInFortnight,
  getCurrentCalendarFortnightRef,
  getDaysInCalendarMonth,
  isCalendarFortnightCurrent,
  isCalendarFortnightNext,
} from '@/lib/fortnight-calendar';
import type { DuePaymentItem } from '@/types/catalog';
import type { SettledCardStatement } from '@/lib/finance/credit-card-upcoming-payments-chart';
import { loadLoanOutstandingByWallet } from '@/lib/finance/wallet-loan-outstanding';

export {
  buildCardStatementObligation,
  computeNextDuePayment,
  paymentAppliesToStatementPeriod,
  reconcileDuePaymentItemCanonicalFields,
  resolveCreditCardStatementWindow,
  toDuePaymentItemFields,
  toPlannerCardPaymentStatusUi,
  type CardStatementObligationDto,
  type CardStatementObligationStatus,
  type CardObligationAmountSource,
  type ComputeNextDuePaymentInput,
  type CreditCardStatementWindow,
  type PlannerCardPaymentStatusUi,
} from '@/lib/finance/card-statement-obligation';

const MAX_PAYMENT_HISTORY = 25;

const toDateOnlyString = (date: Date) => formatCalendarDate(date);

const createCalendarDate = (year: number, month: number, day: number) =>
  parseCalendarDate(
    `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
  );

const clampDayToMonth = (year: number, month: number, day: number) =>
  Math.min(day, new Date(Date.UTC(year, month, 0)).getUTCDate());

const addMonths = (date: Date, months: number, targetDay: number) => {
  const monthIndex = date.getUTCMonth() + months;
  const year = date.getUTCFullYear() + Math.floor(monthIndex / 12);
  const normalizedMonth = ((monthIndex % 12) + 12) % 12;
  const month = normalizedMonth + 1;
  return createCalendarDate(year, month, clampDayToMonth(year, month, targetDay));
};

async function loadSettledStatement(
  creditCardId: number,
  ownerFilter: OwnerFilter,
  today: Date,
): Promise<SettledCardStatement | null> {
  return (await getCreditCardStatementByOwner(creditCardId, ownerFilter, today)).settled_statement;
}

export async function getCreditCardStatementByOwner(
  creditCardId: number,
  ownerFilter: OwnerFilter,
  asOf?: Date,
) {
  const card = await prisma.wallet.findFirst({
    where: { id: creditCardId, ...ownerFilter },
    select: {
      id: true,
      name: true,
      type: true,
      amount: true,
      credit_limit: true,
      temporary_credit_limit: true,
      cutoff_day: true,
      due_day: true,
      minimum_payment: true,
    },
  });

  if (!card) {
    throw new DomainError('P2025', 'Tarjeta no encontrada');
  }

  if (
    !isCreditWalletType(card.type) ||
    card.cutoff_day == null ||
    card.due_day == null
  ) {
    throw new DomainError('INVALID_CREDIT_CARD', 'La billetera no está configurada como tarjeta de crédito');
  }

  const normalizedAsOf = asOf ?? new Date();
  const window = resolveCreditCardStatementWindow(
    normalizedAsOf,
    card.cutoff_day,
    card.due_day,
  );
  const isPastCycle = isPastStatementWindow(window);
  const paymentWhereBase = {
    ...ownerFilter,
    credit_card_wallet_id: creditCardId,
  };

  // Only load purchases in the statement/cycle windows (+ open cuotas).
  // Unbounded is_paid history was the main latency on credit detail open.
  const purchaseWindowStart =
    window.statementStart.getTime() <= window.currentCycleStart.getTime()
      ? window.statementStart
      : window.currentCycleStart;
  const purchaseWindowEnd =
    window.statementEnd.getTime() >= window.currentCycleEnd.getTime()
      ? window.statementEnd
      : window.currentCycleEnd;
  const purchaseDays = calendarDayRange(purchaseWindowStart, purchaseWindowEnd);
  const statementDays = calendarDayRange(window.statementStart, window.statementEnd);
  const cycleDays = calendarDayRange(window.currentCycleStart, window.currentCycleEnd);

  const [purchases, payments, paymentTotals, statementImports, cardPlans, datedCuotas] =
    await Promise.all([
    prisma.expense.findMany({
      where: {
        ...ownerFilter,
        wallet_id: creditCardId,
        is_paid: true,
        OR: [
          whereExpenseEffectiveBetween(purchaseDays.gte, purchaseDays.lte),
          {
            AND: [
              { credit_installment_current: { not: null } },
              { credit_installment_total: { not: null } },
            ],
          },
        ],
      },
      select: {
        id: true,
        wallet_id: true,
        description: true,
        amount: true,
        payment_date: true,
        created_at: true,
        credit_installment_current: true,
        credit_installment_total: true,
        category: { select: { name: true, icon: true } },
        fortnight: {
          select: { id: true, year: true, month: true, period: true },
        },
      },
      orderBy: [{ payment_date: 'desc' }, { created_at: 'desc' }],
    }),
    prisma.creditCardPayment.findMany({
      where: paymentWhereBase,
      include: {
        source_wallet: { select: { id: true, name: true } },
        credit_card_wallet: { select: { id: true, name: true } },
      },
      orderBy: { paid_at: 'desc' },
      take: MAX_PAYMENT_HISTORY,
    }),
    Promise.all([
      prisma.creditCardPayment.aggregate({
        where: {
          ...paymentWhereBase,
          paid_at: { gt: window.statementEnd },
        },
        _sum: { amount: true },
      }),
      sumPaymentsAppliedToStatementByWallet(
        [creditCardId],
        window,
        ownerFilter,
      ).then((m) => m.get(creditCardId) ?? 0),
      prisma.creditCardPayment.aggregate({
        where: {
          ...paymentWhereBase,
          paid_at: wallClockDayRange(window.currentCycleStart, window.currentCycleEnd),
        },
        _sum: { amount: true },
      }),
    ]),
    prisma.creditCardStatementImport.findMany({
      where: { wallet_id: creditCardId },
      orderBy: { created_at: 'desc' },
      select: {
        wallet_id: true,
        total_due: true,
        payment_due_date: true,
        minimum_payment: true,
        period_end: true,
        created_at: true,
      },
    }),
    prisma.creditCardPaymentPlan.findMany({
      where: {
        ...ownerFilter,
        credit_card_wallet_id: creditCardId,
      },
      select: {
        planned_amount: true,
        declared_zero: true,
        scope: true,
        cycle_count: true,
        valid_until: true,
        anchor_statement_end: true,
        updated_at: true,
        created_at: true,
        fortnight: { select: { year: true, month: true } },
      },
    }),
    loadDatedCuotas(ownerFilter, [creditCardId]),
  ]);

  const activePlan = selectActivePlannedOverride(
    cardPlans.map((plan) => toStoredPaymentPlanWrite(plan)),
    {
      statementEnd: formatCalendarDate(window.statementEnd),
      statementDueDate: formatCalendarDate(window.statementDueDate),
    },
    { cutoffDay: card.cutoff_day, dueDay: card.due_day },
  );
  const declaredZero = activePlan.explicitZero;

  const recentImport = resolveStatementImportForStatementWindow(
    statementImports,
    creditCardId,
    window,
  );

  const importedTotalDue =
    recentImport?.total_due != null ? Number(recentImport.total_due) : null;
  const importedMinimumPayment =
    recentImport?.minimum_payment != null
      ? Number(recentImport.minimum_payment)
      : null;

  const statementPurchases = purchases
    .map((expense) => ({
      ...expense,
      effectiveDate: expenseEffectiveDate(expense),
      amount: Number(expense.amount),
    }))
    .filter((expense) =>
      isInDateRange(expense.effectiveDate, statementDays),
    );

  const currentCyclePurchases = purchases
    .map((expense) => ({
      ...expense,
      effectiveDate: expenseEffectiveDate(expense),
      amount: Number(expense.amount),
    }))
    .filter((expense) =>
      isInDateRange(expense.effectiveDate, cycleDays),
    );

  /** Cuotas con pagos aún pendientes (cuota actual estrictamente menor al total). */
  const installmentActivePurchases = latestRegisteredCuotas(purchases)
    .filter(
      (e) =>
        e.credit_installment_current != null &&
        e.credit_installment_total != null &&
        e.credit_installment_current < e.credit_installment_total,
    )
    .map((expense) => ({
      ...expense,
      effectiveDate: expenseEffectiveDate(expense),
      amount: Number(expense.amount),
    }))
    .sort(
      (a, b) => b.effectiveDate.getTime() - a.effectiveDate.getTime(),
    )
    .map((expense) => ({
      id: expense.id,
      description: expense.description,
      amount: expense.amount,
      payment_date: toDateOnlyString(expense.effectiveDate),
      category: expense.category?.name ?? '',
      categoryIcon: expense.category?.icon ?? null,
      fortnight_id: expense.fortnight.id,
      fortnight_year: expense.fortnight.year,
      fortnight_month: expense.fortnight.month,
      fortnight_period: expense.fortnight.period,
      credit_installment_current: expense.credit_installment_current,
      credit_installment_total: expense.credit_installment_total,
    }));

  const lastStatementBalance = statementPurchases.reduce(
    (sum, expense) => sum + expense.amount,
    0,
  );
  const [afterCutoffAgg, paymentsAppliedToStatementTotal, currentCycleAgg] =
    paymentTotals;
  const paymentsAfterCutoffTotal = Number(afterCutoffAgg._sum.amount ?? 0);
  const currentCyclePurchasesTotal = currentCyclePurchases.reduce(
    (sum, expense) => sum + expense.amount,
    0,
  );
  const currentCyclePaymentsTotal = Number(currentCycleAgg._sum.amount ?? 0);
  const currentBalance = Number(card.amount);
  const creditLimit = card.credit_limit == null ? null : Number(card.credit_limit);
  const temporaryCreditLimit =
    card.temporary_credit_limit == null ? null : Number(card.temporary_credit_limit);

  const cuotas = cuotasForStatement({
    registered: purchases,
    dated: datedCuotas,
    walletId: creditCardId,
    window,
    cutoffDay: card.cutoff_day,
    dueDay: card.due_day,
    hasStatementImport: recentImport != null,
  });

  const statementPayoff = resolveStatementPayoff({
    lastStatementBalance,
    projectedStatementInstallmentsTotal: cuotas.projected,
    datedInstallmentsTotal: cuotas.dated,
    paymentsAppliedToStatement: paymentsAppliedToStatementTotal,
    importedTotalDue,
    outstandingBalance: currentBalance,
    dueDay: card.due_day,
    cutoffDay: card.cutoff_day,
    currentCyclePurchasesTotal,
    currentCyclePaymentsTotal,
    asOfYmd: toDateOnlyString(normalizedAsOf),
    currentCycleEndYmd: toDateOnlyString(window.currentCycleEnd),
    allowOutstandingBalanceFallback:
      statementImports.length === 0 || recentImport != null,
    isPastCycle,
  });

  const statementDueDateYmd = recentImport?.payment_due_date
    ? toDateOnlyString(recentImport.payment_due_date)
    : toDateOnlyString(window.statementDueDate);

  const periodObligation = getCardPeriodObligation({
    outstandingBalance: currentBalance,
    dueInPeriod: true,
    ...statementFigureInput({
      source: statementPayoff.source,
      payoff: statementPayoff.amount,
      paymentsApplied: paymentsAppliedToStatementTotal,
    }),
    statementIsEstimate: statementPayoff.source === 'projection',
    statementMinimum: importedMinimumPayment,
    // The saved minimum is today's; it says nothing about a past cycle.
    persistedMinimum:
      isPastCycle || card.minimum_payment == null
        ? null
        : Number(card.minimum_payment),
    paymentsApplied: paymentsAppliedToStatementTotal,
    explicitZero: declaredZero,
    planWrites: cardPlans.map((plan) => toStoredPaymentPlanWrite(plan)),
    cycle: {
      statementEnd: formatCalendarDate(window.statementEnd),
      statementDueDate: formatCalendarDate(window.statementDueDate),
    },
    cutoffDay: card.cutoff_day,
    dueDay: card.due_day,
  });
  const loanOutstanding =
    (await loadLoanOutstandingByWallet(ownerFilter)).get(card.id) ?? 0;
  // Cuotas looks ahead from today, so it needs today's statement whatever cycle is shown.
  const today = new Date();
  const todayStatementEnd = resolveCreditCardStatementWindow(
    today,
    card.cutoff_day,
    card.due_day,
  ).statementEnd;
  const settledStatement: SettledCardStatement | null =
    formatCalendarDate(todayStatementEnd) !== formatCalendarDate(window.statementEnd)
      ? await loadSettledStatement(creditCardId, ownerFilter, today)
      : periodObligation.amount === 0
        ? {
            statement_end: formatCalendarDate(window.statementEnd),
            cycle_end: formatCalendarDate(window.currentCycleEnd),
          }
        : null;
  const nextDuePayment =
    periodObligation.confidence === 'missing'
      ? 0
      : (periodObligation.amount ?? 0);
  const usesDatedCuotas = periodObligation.basis === 'msi_installments';
  const visibleDueDateYmd = usesDatedCuotas
    ? visibleDueDateWithCuotas({
        statementDueDate: statementDueDateYmd,
        firstPendingDue: cuotas.firstPendingDue,
        hasCharges: lastStatementBalance + cuotas.projected > 0,
      })
    : statementDueDateYmd;

  return {
    credit_card_id: card.id,
    name: card.name,
    type: card.type,
    current_balance: currentBalance,
    credit_limit: creditLimit,
    temporary_credit_limit: temporaryCreditLimit,
    // Free credit: limit − card balance − what linked or card-paid loans still owe.
    available_credit: (() => {
      const free = getWalletAvailableCredit({
        amount: currentBalance,
        credit_limit: creditLimit,
        temporary_credit_limit: temporaryCreditLimit,
      });
      return free == null ? null : free - loanOutstanding;
    })(),
    loan_outstanding: loanOutstanding,
    cutoff_day: card.cutoff_day,
    due_day: card.due_day,
    statement_start: toDateOnlyString(window.statementStart),
    statement_end: toDateOnlyString(window.statementEnd),
    statement_due_date: visibleDueDateYmd,
    next_due_payment_source: usesDatedCuotas
      ? ('scheduled_calendar' as const)
      : null,
    current_cycle_start: toDateOnlyString(window.currentCycleStart),
    current_cycle_end: toDateOnlyString(window.currentCycleEnd),
    outstanding_balance: currentBalance,
    last_statement_balance: lastStatementBalance,
    projected_installments_total: cuotas.projected,
    dated_installments_total: cuotas.dated,
    payments_since_last_cutoff: paymentsAfterCutoffTotal,
    payments_applied_to_statement: paymentsAppliedToStatementTotal,
    imported_statement_total: importedTotalDue,
    next_due_payment: nextDuePayment,
    period_obligation: periodObligation,
    settled_statement: settledStatement,
    declared_zero: declaredZero,
    minimum_payment: importedMinimumPayment,
    current_cycle_purchases: currentCyclePurchasesTotal,
    current_cycle_payments: currentCyclePaymentsTotal,
    statement_purchases: statementPurchases.map((expense) => ({
      id: expense.id,
      description: expense.description,
      amount: expense.amount,
      payment_date: toDateOnlyString(expense.effectiveDate),
      category: expense.category?.name ?? '',
      categoryIcon: expense.category?.icon ?? null,
      fortnight_id: expense.fortnight.id,
      fortnight_year: expense.fortnight.year,
      fortnight_month: expense.fortnight.month,
      fortnight_period: expense.fortnight.period,
      credit_installment_current: expense.credit_installment_current,
      credit_installment_total: expense.credit_installment_total,
    })),
    current_cycle_purchase_items: currentCyclePurchases.map((expense) => ({
      id: expense.id,
      description: expense.description,
      amount: expense.amount,
      payment_date: toDateOnlyString(expense.effectiveDate),
      category: expense.category?.name ?? '',
      categoryIcon: expense.category?.icon ?? null,
      fortnight_id: expense.fortnight.id,
      fortnight_year: expense.fortnight.year,
      fortnight_month: expense.fortnight.month,
      fortnight_period: expense.fortnight.period,
      credit_installment_current: expense.credit_installment_current,
      credit_installment_total: expense.credit_installment_total,
    })),
    installment_active_purchases: installmentActivePurchases,
    payment_history: payments.map((payment) => ({
      id: payment.id,
      amount: Number(payment.amount),
      paid_at: wallClockDay(payment.paid_at),
      note: payment.note ?? null,
      source_wallet_id: payment.source_wallet_id,
      source_wallet_name: payment.source_wallet?.name ?? 'Ya pagado',
      credit_card_wallet_id: payment.credit_card_wallet_id,
      credit_card_wallet_name: payment.credit_card_wallet.name,
    })),
  };
}

export type CreditCardStatementObligationBreakdown = {
  last_statement_balance: number;
  payments_applied_to_statement: number;
  next_due_payment: number;
};

/** Filas precargadas para proyección de liquidez (evita N consultas por periodo). */
export type CardLedgerExpenseRow = {
  wallet_id: number;
  amount: number;
  effectiveAt: Date;
};

export type CardLedgerPaymentRow = {
  credit_card_wallet_id: number;
  amount: number;
  paid_at: Date;
};

export type CreditCardStatementObligationWithCycle =
  CreditCardStatementObligationBreakdown & {
    current_cycle_purchases: number;
  };

/** Card metadata for {@link buildCardObligationsFromLedger} (shared obligation kernel). */
export type CardObligationFromLedgerInput = {
  walletId: number;
  walletName: string;
  walletType: string;
  outstandingBalance: number;
  cutoffDay: number;
  dueDay: number;
  importedTotalDue?: number | null;
  importedMinimumPayment?: number | null;
  /** From `cuotasForStatement` for the same window. */
  cuotas?: StatementCuotas;
};

export type StatementImportRow = {
  wallet_id: number;
  total_due: unknown;
  minimum_payment?: unknown;
  period_end: Date | null;
  payment_due_date?: Date | null;
  created_at: Date;
};

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

const importMatchesStatementWindow = (
  row: StatementImportRow,
  window: CreditCardStatementWindow,
): boolean => {
  const windowEndMin = new Date(window.statementEnd.getTime() - SEVEN_DAYS_MS);
  const windowEndMax = new Date(window.statementEnd.getTime() + SEVEN_DAYS_MS);
  if (
    row.period_end != null &&
    row.period_end.getTime() >= windowEndMin.getTime() &&
    row.period_end.getTime() <= windowEndMax.getTime()
  ) {
    return true;
  }

  const dueDate = row.payment_due_date;
  if (dueDate == null) {
    return false;
  }
  const dueMin = new Date(window.statementDueDate.getTime() - SEVEN_DAYS_MS);
  const dueMax = new Date(window.statementDueDate.getTime() + SEVEN_DAYS_MS);
  return (
    dueDate.getTime() >= dueMin.getTime() &&
    dueDate.getTime() <= dueMax.getTime()
  );
};

/**
 * Statement imports are authoritative only for their matching statement/due
 * window. If several imports match the same window, the newest upload wins.
 */
export const resolveStatementImportForStatementWindow = <
  T extends StatementImportRow,
>(
  imports: T[],
  walletId: number,
  window: CreditCardStatementWindow,
): T | null => {
  return imports
    .filter((i) => i.wallet_id === walletId)
    .filter((i) => importMatchesStatementWindow(i, window))
    .sort((a, b) => b.created_at.getTime() - a.created_at.getTime())[0] ?? null;
};

export const resolveImportedTotalDueForStatementWindow = (
  imports: StatementImportRow[],
  walletId: number,
  window: CreditCardStatementWindow,
): number | null => {
  const chosen = resolveStatementImportForStatementWindow(
    imports,
    walletId,
    window,
  );
  if (chosen?.total_due != null) {
    return Number(chosen.total_due);
  }
  return null;
};

/** Issuer minimum for the matching statement window. Missing stays null. */
export const resolveImportedMinimumPaymentForStatementWindow = (
  imports: StatementImportRow[],
  walletId: number,
  window: CreditCardStatementWindow,
): number | null => {
  const chosen = resolveStatementImportForStatementWindow(
    imports,
    walletId,
    window,
  );
  if (chosen?.minimum_payment == null) return null;
  const value = Number(chosen.minimum_payment);
  if (!Number.isFinite(value) || value <= 0) return null;
  return value;
};

/** Civil days of a window, resolved once and shared by every card in it. */
const ledgerDayRanges = (window: CreditCardStatementWindow) => ({
  statementDays: calendarDayRange(window.statementStart, window.statementEnd),
  cycleDays: calendarDayRange(window.currentCycleStart, window.currentCycleEnd),
  cyclePaymentDays: wallClockDayRange(
    window.currentCycleStart,
    window.currentCycleEnd,
  ),
});

const aggregateLedgerActivityForCard = (
  walletId: number,
  window: CreditCardStatementWindow,
  { statementDays, cycleDays, cyclePaymentDays }: ReturnType<typeof ledgerDayRanges>,
  expenses: CardLedgerExpenseRow[],
  payments: CardLedgerPaymentRow[],
) => {

  let lastStatementBalance = 0;
  let currentCyclePurchases = 0;
  let currentCyclePayments = 0;
  for (const e of expenses) {
    if (e.wallet_id !== walletId) continue;
    if (isInDateRange(e.effectiveAt, statementDays)) {
      lastStatementBalance += e.amount;
    }
    if (isInDateRange(e.effectiveAt, cycleDays)) {
      currentCyclePurchases += e.amount;
    }
  }
  let paymentsAppliedToStatement = 0;
  for (const p of payments) {
    if (p.credit_card_wallet_id !== walletId) continue;
    if (
      paymentAppliesToStatementPeriod(
        p.paid_at,
        window.statementEnd,
        window.statementDueDate,
        window.currentCycleEnd,
      )
    ) {
      paymentsAppliedToStatement += p.amount;
    }
    if (isInDateRange(p.paid_at, cyclePaymentDays)) {
      currentCyclePayments += p.amount;
    }
  }

  return {
    lastStatementBalance,
    paymentsAppliedToStatement,
    currentCyclePurchases,
    currentCyclePayments,
  };
};

/**
 * Builds canonical card obligations from a preloaded ledger (liquidity, batch projection).
 */
export const buildCardObligationsFromLedger = (
  cards: CardObligationFromLedgerInput[],
  window: CreditCardStatementWindow,
  expenses: CardLedgerExpenseRow[],
  payments: CardLedgerPaymentRow[],
  asOfYmd: string,
  options?: {
    /** When false, empty future cycles do not invent dues from today's wallet debt. */
    allowOutstandingBalanceFallback?: boolean;
  },
): Map<
  number,
  CreditCardStatementObligationWithCycle & {
    is_estimate?: boolean;
    obligation_amount_source?: CardObligationAmountSource;
    statement_payoff?: number | null;
  }
> => {
  const result = new Map<
    number,
    CreditCardStatementObligationWithCycle & {
      is_estimate?: boolean;
      obligation_amount_source?: CardObligationAmountSource;
      statement_payoff?: number | null;
    }
  >();
  const allowOutstandingBalanceFallback =
    options?.allowOutstandingBalanceFallback ?? true;
  const dayRanges = ledgerDayRanges(window);

  for (const card of cards) {
    const {
      lastStatementBalance,
      paymentsAppliedToStatement,
      currentCyclePurchases,
      currentCyclePayments,
    } = aggregateLedgerActivityForCard(
      card.walletId,
      window,
      dayRanges,
      expenses,
      payments,
    );

    const obligation = buildCardStatementObligation({
      walletId: card.walletId,
      walletName: card.walletName,
      walletType: card.walletType,
      cutoffDay: card.cutoffDay,
      dueDay: card.dueDay,
      window,
      lastStatementBalance,
      paymentsAppliedToStatement,
      importedTotalDue: card.importedTotalDue ?? null,
      outstandingBalance: card.outstandingBalance,
      minimumPayment: card.importedMinimumPayment ?? null,
      projectedStatementInstallmentsTotal: card.cuotas?.projected ?? 0,
      datedInstallmentsTotal: card.cuotas?.dated ?? 0,
      currentCyclePurchasesTotal: currentCyclePurchases,
      currentCyclePaymentsTotal: currentCyclePayments,
      asOfYmd,
      plannedGrossAmount: null,
      allowOutstandingBalanceFallback,
    });

    result.set(card.walletId, {
      last_statement_balance: obligation.lastStatementBalance,
      payments_applied_to_statement: obligation.paymentsAppliedToStatement,
      next_due_payment: obligation.remainingStatementDue,
      current_cycle_purchases: currentCyclePurchases,
      is_estimate: obligation.isEstimate,
      obligation_amount_source: obligation.obligationAmountSource,
      statement_payoff: obligation.statementPayoff,
    });
  }

  return result;
};

const expenseOwnerWhereSql = (ownerFilter: OwnerFilter) => {
  if (ownerFilter.user_id !== null) {
    return Prisma.sql`e."user_id" = ${ownerFilter.user_id} AND e."house_id" IS NULL`;
  }
  return Prisma.sql`e."user_id" IS NULL AND e."house_id" = ${ownerFilter.house_id}`;
};

const creditPaymentOwnerWhereSql = (ownerFilter: OwnerFilter) => {
  if (ownerFilter.user_id !== null) {
    return Prisma.sql`p."user_id" = ${ownerFilter.user_id} AND p."house_id" IS NULL`;
  }
  return Prisma.sql`p."user_id" IS NULL AND p."house_id" = ${ownerFilter.house_id}`;
};

/**
 * Carga compras pagadas y pagos a TC en un rango; {@link computeObligationBreakdownFromLedger}
 * reproduce la misma lógica que las agregaciones por ventana.
 */
export async function loadCreditCardActivityLedger(
  cardIds: number[],
  ownerFilter: OwnerFilter,
  rangeStart: Date,
  rangeEnd: Date,
): Promise<{
  expenses: CardLedgerExpenseRow[];
  payments: CardLedgerPaymentRow[];
}> {
  if (cardIds.length === 0) {
    return { expenses: [], payments: [] };
  }

  const ownerExpense = expenseOwnerWhereSql(ownerFilter);
  const ownerPayment = creditPaymentOwnerWhereSql(ownerFilter);
  const purchaseDays = calendarDayRange(rangeStart, rangeEnd);
  const paymentDays = wallClockDayRange(rangeStart, rangeEnd);

  const [expenseRows, paymentRows] = await Promise.all([
    prisma.$queryRaw<
      Array<{ wallet_id: number; amount: unknown; eff: Date }>
    >`
      SELECT e."wallet_id", e."amount",
        ${EXPENSE_EFFECTIVE_AT_SQL} AS eff
      FROM "Expense" e
      WHERE e."is_paid" = true
        AND e."wallet_id" IN (${Prisma.join(cardIds)})
        AND ${EXPENSE_EFFECTIVE_AT_SQL} >= ${purchaseDays.gte}
        AND ${EXPENSE_EFFECTIVE_AT_SQL} <= ${purchaseDays.lte}
        AND ${ownerExpense}
    `,
    prisma.$queryRaw<
      Array<{ credit_card_wallet_id: number; amount: unknown; paid_at: Date }>
    >`
      SELECT p."credit_card_wallet_id", p."amount", p."paid_at"
      FROM "CreditCardPayment" p
      WHERE p."credit_card_wallet_id" IN (${Prisma.join(cardIds)})
        AND p."paid_at" >= ${paymentDays.gte}
        AND p."paid_at" <= ${paymentDays.lte}
        AND ${ownerPayment}
    `,
  ]);

  return {
    expenses: expenseRows.map((r) => ({
      wallet_id: r.wallet_id,
      amount: Number(r.amount),
      effectiveAt: r.eff,
    })),
    payments: paymentRows.map((r) => ({
      credit_card_wallet_id: r.credit_card_wallet_id,
      amount: Number(r.amount),
      paid_at: r.paid_at,
    })),
  };
}

export const computeObligationBreakdownFromLedger = (
  cardIds: number[],
  window: CreditCardStatementWindow,
  expenses: CardLedgerExpenseRow[],
  payments: CardLedgerPaymentRow[],
  options?: {
    cardsById?: Map<number, CardObligationFromLedgerInput>;
    asOfYmd?: string;
    allowOutstandingBalanceFallback?: boolean;
  },
): Map<number, CreditCardStatementObligationWithCycle> => {
  const asOfYmd =
    options?.asOfYmd ?? formatCalendarDate(window.statementEnd);
  const cards: CardObligationFromLedgerInput[] = cardIds.map((id) => {
    const meta = options?.cardsById?.get(id);
    if (meta) return meta;
    return {
      walletId: id,
      walletName: '',
      walletType: '',
      outstandingBalance: 0,
      cutoffDay: 0,
      dueDay: 0,
      importedTotalDue: null,
    };
  });
  return buildCardObligationsFromLedger(
    cards,
    window,
    expenses,
    payments,
    asOfYmd,
    {
      allowOutstandingBalanceFallback: options?.allowOutstandingBalanceFallback,
    },
  );
};

/**
 * Statement-period obligation per card (same formula as {@link getCreditCardStatementByOwner}).
 * Used for liquidity projection across future cutoffs.
 */
export async function getStatementObligationBreakdownByWallet(
  cardIds: number[],
  window: CreditCardStatementWindow,
  ownerFilter: OwnerFilter,
): Promise<Map<number, CreditCardStatementObligationBreakdown>> {
  if (cardIds.length === 0) {
    return new Map();
  }

  const [purchases, payments] = await Promise.all([
    sumStatementPurchasesByWallet(cardIds, window, ownerFilter),
    sumPaymentsAppliedToStatementByWallet(cardIds, window, ownerFilter),
  ]);

  const result = new Map<number, CreditCardStatementObligationBreakdown>();
  for (const id of cardIds) {
    const lastStatementBalance = purchases.get(id) ?? 0;
    const paymentsAppliedToStatement = payments.get(id) ?? 0;
    const nextDuePayment = Math.max(
      lastStatementBalance - paymentsAppliedToStatement,
      0,
    );
    result.set(id, {
      last_statement_balance: lastStatementBalance,
      payments_applied_to_statement: paymentsAppliedToStatement,
      next_due_payment: nextDuePayment,
    });
  }
  return result;
}

const sumStatementPurchasesByWallet = async (
  cardIds: number[],
  window: CreditCardStatementWindow,
  ownerFilter: OwnerFilter,
) => {
  if (cardIds.length === 0) {
    return new Map<number, number>();
  }

  const ownerSql = expenseOwnerWhereSql(ownerFilter);
  const days = calendarDayRange(window.statementStart, window.statementEnd);
  const rows = await prisma.$queryRaw<Array<{ wallet_id: number; total: unknown }>>`
    SELECT e."wallet_id", COALESCE(SUM(e."amount"), 0) AS total
    FROM "Expense" e
    WHERE e."is_paid" = true
      AND e."wallet_id" IN (${Prisma.join(cardIds)})
      AND ${EXPENSE_EFFECTIVE_AT_SQL} >= ${days.gte}
      AND ${EXPENSE_EFFECTIVE_AT_SQL} <= ${days.lte}
      AND ${ownerSql}
    GROUP BY e."wallet_id"
  `;

  const map = new Map<number, number>();
  for (const row of rows) {
    map.set(row.wallet_id, Number(row.total));
  }
  return map;
};

const sumCurrentCyclePurchasesByWallet = async (
  cardIds: number[],
  window: CreditCardStatementWindow,
  ownerFilter: OwnerFilter,
) => {
  if (cardIds.length === 0) {
    return new Map<number, number>();
  }

  const ownerSql = expenseOwnerWhereSql(ownerFilter);
  const days = calendarDayRange(window.currentCycleStart, window.currentCycleEnd);
  const rows = await prisma.$queryRaw<Array<{ wallet_id: number; total: unknown }>>`
    SELECT e."wallet_id", COALESCE(SUM(e."amount"), 0) AS total
    FROM "Expense" e
    WHERE e."is_paid" = true
      AND e."wallet_id" IN (${Prisma.join(cardIds)})
      AND ${EXPENSE_EFFECTIVE_AT_SQL} >= ${days.gte}
      AND ${EXPENSE_EFFECTIVE_AT_SQL} <= ${days.lte}
      AND ${ownerSql}
    GROUP BY e."wallet_id"
  `;

  const map = new Map<number, number>();
  for (const row of rows) {
    map.set(row.wallet_id, Number(row.total));
  }
  return map;
};

const sumCurrentCyclePaymentsByWallet = async (
  cardIds: number[],
  window: CreditCardStatementWindow,
  ownerFilter: OwnerFilter,
) => {
  if (cardIds.length === 0) {
    return new Map<number, number>();
  }

  const ownerSql = creditPaymentOwnerWhereSql(ownerFilter);
  const days = wallClockDayRange(window.currentCycleStart, window.currentCycleEnd);
  const rows = await prisma.$queryRaw<
    Array<{ credit_card_wallet_id: number; total: unknown }>
  >`
    SELECT p."credit_card_wallet_id", COALESCE(SUM(p."amount"), 0) AS total
    FROM "CreditCardPayment" p
    WHERE p."credit_card_wallet_id" IN (${Prisma.join(cardIds)})
      AND p."paid_at" >= ${days.gte}
      AND p."paid_at" <= ${days.lte}
      AND ${ownerSql}
    GROUP BY p."credit_card_wallet_id"
  `;

  const map = new Map<number, number>();
  for (const row of rows) {
    map.set(row.credit_card_wallet_id, Number(row.total));
  }
  return map;
};

const sumPaymentsAppliedToStatementByWallet = async (
  cardIds: number[],
  window: CreditCardStatementWindow,
  ownerFilter: OwnerFilter,
) => {
  if (cardIds.length === 0) {
    return new Map<number, number>();
  }

  const ownerSql = creditPaymentOwnerWhereSql(ownerFilter);
  const rows = await prisma.$queryRaw<
    Array<{ credit_card_wallet_id: number; total: unknown }>
  >`
    SELECT p."credit_card_wallet_id", COALESCE(SUM(p."amount"), 0) AS total
    FROM "CreditCardPayment" p
    WHERE p."credit_card_wallet_id" IN (${Prisma.join(cardIds)})
      AND p."paid_at" <= ${window.currentCycleEnd}
      AND (
        (p."paid_at" AT TIME ZONE 'UTC')::date
          > (${window.statementEnd} AT TIME ZONE 'UTC')::date
        OR (
          (p."paid_at" AT TIME ZONE 'UTC')::date
            = (${window.statementEnd} AT TIME ZONE 'UTC')::date
          AND p."paid_at" > ${window.statementEnd}
        )
      )
      AND ${ownerSql}
    GROUP BY p."credit_card_wallet_id"
  `;

  const map = new Map<number, number>();
  for (const row of rows) {
    map.set(row.credit_card_wallet_id, Number(row.total));
  }
  return map;
};

type DuePaymentsAsOfOptions = {
  /**
   * When true, keep rows with nextDuePayment === 0 (al corriente en el corte).
   * Always includes `cutoff_day` on each item.
   */
  includeZeroObligation?: boolean;
  asOfForCard?: (card: { due_day: number; cutoff_day: number }) => Date;
  allowOutstandingBalanceFallback?: boolean;
};

const hasPlannerRelevantCardActivity = (item: {
  outstandingBalance: number;
  nextDuePayment: number;
  paymentsAppliedToStatement: number;
  paymentsAppliedToFortnight?: number;
  plannerStatus?: string;
  obligationAmountSource?: string;
}) =>
  item.outstandingBalance > 0 ||
  item.nextDuePayment > 0 ||
  item.paymentsAppliedToStatement > 0 ||
  (item.paymentsAppliedToFortnight ?? 0) > 0 ||
  item.plannerStatus === 'pagado' ||
  item.obligationAmountSource === 'scheduled_calendar';

/**
 * Shows the day of the first pending cuota when the amount comes from cuotas. The
 * row stays in the quincena of its statement, so a day of another one is not shown.
 */
const applyCuotaDueDates = (items: DuePaymentItem[]) => {
  for (const item of items) {
    if (!item.cuotaDueDate || item.periodObligation?.basis !== 'msi_installments') continue;
    const { year, month, period } = getCalendarFortnightRefForYmd(item.statementDueDate);
    if (ymdFallsInFortnight(item.cuotaDueDate, year, month, period)) {
      item.visibleDueDate = item.cuotaDueDate;
    }
  }
};

/**
 * Cards with statement activity and due-day matching `dueDayPredicate`, as of `asOf`.
 */
async function getDuePaymentsWithAsOf(
  ownerFilter: OwnerFilter,
  asOf: Date,
  dueDayPredicate: (dueDay: number) => boolean,
  options?: DuePaymentsAsOfOptions,
): Promise<DuePaymentItem[]> {
  const cards = await prisma.wallet.findMany({
    where: {
      ...ownerFilter,
      active: true,
      type: { in: [PaymentMethodType.CREDIT_CARD, PaymentMethodType.DEPARTMENT_STORE_CARD] },
      cutoff_day: { not: null },
      due_day: { not: null },
    },
    select: {
      id: true,
      name: true,
      type: true,
      provider_icon_key: true,
      amount: true,
      cutoff_day: true,
      due_day: true,
      minimum_payment: true,
    },
  });

  const dueCards = cards.filter((card) => {
    const dueDay = card.due_day!;
    if (!dueDayPredicate(dueDay)) return false;
    if (options?.includeZeroObligation) return true;
    if (Number(card.amount) <= 0) return false;
    return true;
  });

  if (dueCards.length === 0) return [];

  const groups = new Map<string, { asOf: Date; cards: typeof dueCards }>();
  for (const card of dueCards) {
    const cardAsOf =
      options?.asOfForCard?.({
        due_day: card.due_day!,
        cutoff_day: card.cutoff_day!,
      }) ?? asOf;
    const key = `${card.cutoff_day}-${card.due_day}-${cardAsOf.toISOString()}`;
    const existing = groups.get(key);
    if (existing) {
      existing.cards.push(card);
    } else {
      groups.set(key, { asOf: cardAsOf, cards: [card] });
    }
  }

  const purchaseSums = new Map<number, number>();
  const paymentSums = new Map<number, number>();
  const currentCyclePurchaseSums = new Map<number, number>();
  const currentCyclePaymentSums = new Map<number, number>();
  const importedTotalByWallet = new Map<number, number>();
  const importedMinimumByWallet = new Map<number, number>();
  const hasAlignedImportByWallet = new Map<number, boolean>();
  const cuotasByWallet = new Map<number, StatementCuotas>();
  const statementDueByWallet = new Map<number, string>();
  const currentCycleEndByWallet = new Map<number, string>();
  const asOfYmdByWallet = new Map<number, string>();
  const windowByWallet = new Map<number, CreditCardStatementWindow>();

  const dueCardIds = dueCards.map((c) => c.id);
  // Shared inputs fetched once for every group: imports are filtered per wallet
  // in resolveStatementImportForStatementWindow, and installment rows have no
  // window dependence, so a superset fetch is exact.
  const [allImports, installmentRows, datedCuotas] = await Promise.all([
    prisma.creditCardStatementImport.findMany({
      where: { wallet_id: { in: dueCardIds } },
      orderBy: { created_at: 'desc' },
      select: {
        wallet_id: true,
        total_due: true,
        period_end: true,
        payment_due_date: true,
        minimum_payment: true,
        created_at: true,
      },
    }),
    loadRegisteredInstallments(ownerFilter, dueCardIds),
    loadDatedCuotas(ownerFilter, dueCardIds),
  ]);

  const emptySums = new Map<number, number>();
  // Groups touch disjoint wallet ids, so concurrent map writes are safe. The
  // planner-month computation is deduped per request (see
  // getDuePaymentsForPlannerMonth), so this burst runs once per render and the
  // pg pool caps concurrency.
  await Promise.all(
    [...groups.values()].map(async (group) => {
      const { asOf: groupAsOf, cards: cardsInGroup } = group;
      const head = cardsInGroup[0];
      const window = resolveCreditCardStatementWindow(
        groupAsOf,
        head.cutoff_day!,
        head.due_day!,
      );
      const cardIds = cardsInGroup.map((c) => c.id);
      const dueStr = toDateOnlyString(window.statementDueDate);
      const cycleEndStr = toDateOnlyString(window.currentCycleEnd);
      for (const id of cardIds) {
        statementDueByWallet.set(id, dueStr);
        currentCycleEndByWallet.set(id, cycleEndStr);
        windowByWallet.set(id, window);
      }

      const needsCycleSums = head.due_day! < head.cutoff_day!;
      const [purchases, payments, cyclePurchases, cyclePayments] =
        await Promise.all([
          sumStatementPurchasesByWallet(cardIds, window, ownerFilter),
          sumPaymentsAppliedToStatementByWallet(cardIds, window, ownerFilter),
          needsCycleSums
            ? sumCurrentCyclePurchasesByWallet(cardIds, window, ownerFilter)
            : emptySums,
          needsCycleSums
            ? sumCurrentCyclePaymentsByWallet(cardIds, window, ownerFilter)
            : emptySums,
        ]);

      for (const [id, value] of cyclePurchases) {
        currentCyclePurchaseSums.set(id, value);
      }
      for (const [id, value] of cyclePayments) {
        currentCyclePaymentSums.set(id, value);
      }

      for (const wid of cardIds) {
        const selectedImport = resolveStatementImportForStatementWindow(
          allImports,
          wid,
          window,
        );
        if (selectedImport != null) {
          hasAlignedImportByWallet.set(wid, true);
        }
        if (selectedImport?.total_due != null) {
          importedTotalByWallet.set(wid, Number(selectedImport.total_due));
        }
        const minimum = resolveImportedMinimumPaymentForStatementWindow(
          allImports,
          wid,
          window,
        );
        if (minimum != null) {
          importedMinimumByWallet.set(wid, minimum);
        }
      }

      for (const id of cardIds) {
        cuotasByWallet.set(
          id,
          cuotasForStatement({
            registered: installmentRows,
            dated: datedCuotas,
            walletId: id,
            window,
            cutoffDay: head.cutoff_day!,
            dueDay: head.due_day!,
            hasStatementImport: hasAlignedImportByWallet.get(id) === true,
          }),
        );
      }

      for (const [id, value] of purchases) {
        purchaseSums.set(id, value);
      }
      for (const [id, value] of payments) {
        paymentSums.set(id, value);
      }
      for (const id of cardIds) {
        asOfYmdByWallet.set(id, toDateOnlyString(groupAsOf));
      }
    }),
  );

  const items = dueCards.map((card) => {
    const lastStatementBalance = purchaseSums.get(card.id) ?? 0;
    const paymentsAppliedToStatement = paymentSums.get(card.id) ?? 0;
    const importedTotalDue = importedTotalByWallet.get(card.id) ?? null;
    const outstandingBalance = Number(card.amount);
    const window = windowByWallet.get(card.id)!;
    const cuotas = cuotasByWallet.get(card.id) ?? NO_STATEMENT_CUOTAS;
    const asOfYmd = asOfYmdByWallet.get(card.id) ?? toDateOnlyString(asOf);
    // Historical fortnights pass false. Total card debt is never the corte.
    // Without a statement, ledger, or open-cycle figure, statementPayoff stays null.
    const allowOutstandingBalanceFallback =
      options?.allowOutstandingBalanceFallback ?? true;

    const obligation = buildCardStatementObligation({
      walletId: card.id,
      walletName: card.name,
      walletType: card.type,
      cutoffDay: card.cutoff_day!,
      dueDay: card.due_day!,
      window,
      lastStatementBalance,
      paymentsAppliedToStatement,
      importedTotalDue,
      outstandingBalance,
      minimumPayment: importedMinimumByWallet.get(card.id) ?? null,
      persistedMinimumPayment:
        card.minimum_payment == null ? null : Number(card.minimum_payment),
      projectedStatementInstallmentsTotal: cuotas.projected,
      datedInstallmentsTotal: cuotas.dated,
      currentCyclePurchasesTotal: currentCyclePurchaseSums.get(card.id) ?? 0,
      currentCyclePaymentsTotal: currentCyclePaymentSums.get(card.id) ?? 0,
      asOfYmd,
      plannedGrossAmount: null,
      allowOutstandingBalanceFallback,
      isPastCycle: isPastStatementWindow(window),
    });

    const fields = toDuePaymentItemFields(obligation);

    return {
      walletId: card.id,
      walletName: card.name,
      walletType: card.type,
      providerIconKey: card.provider_icon_key ?? null,
      dueDay: card.due_day!,
      cutoff_day: card.cutoff_day!,
      installmentPlanDue: cuotas.pendingPlan,
      cuotaDueDate: visibleDueDateWithCuotas({
        statementDueDate: fields.statementDueDate,
        firstPendingDue: cuotas.firstPendingDue,
        hasCharges: lastStatementBalance + cuotas.projected > 0,
      }),
      ...fields,
    };
  });

  // When includeZeroObligation, keep all due-day rows here. Fortnight payments /
  // pagado are unknown until applyPlannerLayerToDueItems — filtering early drops
  // fully paid Liverpool-style rows (debt 0, statement credit 0, fortnight pay > 0).
  if (options?.includeZeroObligation) {
    return items;
  }
  return items.filter(
    (item) =>
      item.nextDuePayment > 0 ||
      (item.statementPayoff == null && item.outstandingBalance > 0),
  );
}

export async function getDuePaymentsForCurrentFortnight(
  ownerFilter: OwnerFilter,
) {
  const now = new Date();
  const current = getCurrentCalendarFortnightRef(now);
  const [items, fortnightId] = await Promise.all([
    getDuePaymentsWithAsOf(
      ownerFilter,
      now,
      (dueDay) =>
        dueDayFallsInFortnight(
          dueDay,
          current.year,
          current.month,
          current.period,
        ),
    ),
    resolveFortnightIdForDate(ownerFilter, now),
  ]);
  await applyPlannerLayerToDueItems(items, fortnightId, ownerFilter);
  applyCuotaDueDates(items);
  return items;
}

async function getDuePaymentsForPlannerMonthImpl(
  ownerFilter: OwnerFilter,
  year: number,
  month: number,
) {
  const asOfForVisibleDueDate = (card: {
    due_day: number;
    cutoff_day: number;
  }) =>
    plannerAsOfForCardMonth({
      year,
      month,
      cutoffDay: card.cutoff_day,
      dueDay: card.due_day,
    });

  // Fallback only; planner rows use each card's visible due date so cards with
  // due day before cutoff stay on the statement that is actually due this month.
  const asOfFirst = createCalendarDate(year, month, 14);
  const lastDay = getDaysInCalendarMonth(year, month);
  const asOfSecond = createCalendarDate(year, month, lastDay - 1);
  const allowFirstDebtFallback =
    isCalendarFortnightCurrent(year, month, 'FIRST') ||
    isCalendarFortnightNext(year, month, 'FIRST');
  const allowSecondDebtFallback =
    isCalendarFortnightCurrent(year, month, 'SECOND') ||
    isCalendarFortnightNext(year, month, 'SECOND');

  const [first, second, fortnightFirst, fortnightSecond] = await Promise.all([
    getDuePaymentsWithAsOf(
      ownerFilter,
      asOfFirst,
      (dueDay) => dueDayFallsInFortnight(dueDay, year, month, 'FIRST'),
      {
        includeZeroObligation: true,
        asOfForCard: asOfForVisibleDueDate,
        allowOutstandingBalanceFallback: allowFirstDebtFallback,
      },
    ),
    getDuePaymentsWithAsOf(
      ownerFilter,
      asOfSecond,
      (dueDay) => dueDayFallsInFortnight(dueDay, year, month, 'SECOND'),
      {
        includeZeroObligation: true,
        asOfForCard: asOfForVisibleDueDate,
        allowOutstandingBalanceFallback: allowSecondDebtFallback,
      },
    ),
    prisma.fortnight.findFirst({
      where: { ...ownerFilter, year, month, period: 'FIRST' },
      select: { id: true },
    }),
    prisma.fortnight.findFirst({
      where: { ...ownerFilter, year, month, period: 'SECOND' },
      select: { id: true },
    }),
  ]);

  await Promise.all([
    applyPlannerLayerToDueItems(first, fortnightFirst?.id, ownerFilter),
    applyPlannerLayerToDueItems(second, fortnightSecond?.id, ownerFilter),
  ]);

  applyCuotaDueDates(first);
  applyCuotaDueDates(second);

  const dropStaleGap = (item: (typeof first)[number]) =>
    !isStalePastDueGap({
      statementDueDate: item.statementDueDate,
      cutoffDay: item.cutoff_day,
      dueDay: item.dueDay,
      plannerStatus: item.plannerStatus,
      paymentsAppliedToStatement: item.paymentsAppliedToStatement,
      paymentsAppliedToFortnight: item.paymentsAppliedToFortnight,
      nextDuePayment: item.nextDuePayment,
      periodObligation: item.periodObligation,
      obligationAmountSource: item.obligationAmountSource,
      declaredZero: item.declaredZero,
    });

  return {
    first: first.filter(hasPlannerRelevantCardActivity).filter(dropStaleGap),
    second: second.filter(hasPlannerRelevantCardActivity).filter(dropStaleGap),
  };
}

/**
 * Request-scoped memo of the planner-month computation. The monthly panel invokes
 * this (directly plus via report summaries) several times per render; `cache`
 * dedupes those calls within one RSC render and `requestMemo` within one GET
 * route request; both are passthroughs elsewhere (tests, scripts). Keys are
 * primitives because `cache` compares object arguments by reference.
 */
const getDuePaymentsForPlannerMonthCached = cache(
  (
    userId: number | null,
    houseId: number | null,
    year: number,
    month: number,
  ) =>
    requestMemo(ownerMonthKey('planner-card-dues', userId, houseId, year, month), () =>
      getDuePaymentsForPlannerMonthImpl(
        userId != null
          ? { user_id: userId, house_id: null }
          : // OwnerFilter guarantees house_id is set when user_id is null.
            { user_id: null, house_id: houseId as number },
        year,
        month,
      ),
    ),
);

/** Due card payments for Planeación: primera vs segunda quincena del mes mostrado. */
export function getDuePaymentsForPlannerMonth(
  ownerFilter: OwnerFilter,
  year: number,
  month: number,
): ReturnType<typeof getDuePaymentsForPlannerMonthImpl> {
  return getDuePaymentsForPlannerMonthCached(
    ownerFilter.user_id ?? null,
    ownerFilter.house_id ?? null,
    year,
    month,
  );
}

type PlannerCardDueSum = {
  total: number;
  cardCount: number;
  knownPendingCount: number;
  obligationGapCount: number;
  /** Planned slice above recorded debt. Already inside `total`. */
  bankChargesEstimate: number;
  /** That slice on cycles with no statement import. */
  overRecordedEstimate: number;
};

const bankChargeAmount = (
  snapshot: ReturnType<typeof panelSnapshotFromDueItem>,
): number =>
  snapshot.breakdown.find((row) => row.key === BANK_CHARGES_ESTIMATE_KEY)
    ?.amount ?? 0;

const sumCardDueItems = (items: DuePaymentItem[]): PlannerCardDueSum => {
  const snapshots = items.map((item) => panelSnapshotFromDueItem(item));
  const total = snapshots.reduce(
    (sum, snapshot) =>
      sum + (snapshot.countsInKnownTotal ? (snapshot.knownCashAmount ?? 0) : 0),
    0,
  );
  const obligationGapCount = snapshots.filter((snapshot) => snapshot.countsAsGap).length;
  const cardCount = snapshots.filter((snapshot) => snapshot.countsAsPending).length;
  const knownPendingCount = snapshots.filter(
    (snapshot) => snapshot.countsInKnownTotal && (snapshot.knownCashAmount ?? 0) > 0,
  ).length;
  const bankChargesEstimate = snapshots.reduce(
    (sum, snapshot) => sum + bankChargeAmount(snapshot),
    0,
  );
  const overRecordedEstimate = snapshots.reduce(
    (sum, snapshot) =>
      sum + (snapshot.overRecordedMessage ? bankChargeAmount(snapshot) : 0),
    0,
  );
  return {
    total,
    cardCount,
    knownPendingCount,
    obligationGapCount,
    bankChargesEstimate,
    overRecordedEstimate,
  };
};

/** Suma el pago conocido de tarjetas con corte en la quincena. Los huecos no entran como $0. */
export async function sumPlannerCardDueForFortnight(
  ownerFilter: OwnerFilter,
  year: number,
  month: number,
  period: 'FIRST' | 'SECOND',
): Promise<PlannerCardDueSum> {
  const { first, second } = await getDuePaymentsForPlannerMonth(
    ownerFilter,
    year,
    month,
  );
  const items = period === 'FIRST' ? first : second;
  return sumCardDueItems(items);
}

/** Mes completo (vista mensual en panel): 1ª + 2ª quincena sin duplicar tarjetas (cada TC cae en una sola lista). */
export async function sumPlannerCardDueForMonth(
  ownerFilter: OwnerFilter,
  year: number,
  month: number,
): Promise<PlannerCardDueSum> {
  const { first, second } = await getDuePaymentsForPlannerMonth(
    ownerFilter,
    year,
    month,
  );
  return sumCardDueItems([...first, ...second]);
}

export async function sumPlannerCardDueForPeriodScope(
  ownerFilter: OwnerFilter,
  view: 'month' | 'biweekly',
  year: number,
  month: number,
  period: 'FIRST' | 'SECOND',
): Promise<PlannerCardDueSum> {
  if (view === 'month') {
    return sumPlannerCardDueForMonth(ownerFilter, year, month);
  }
  return sumPlannerCardDueForFortnight(ownerFilter, year, month, period);
}

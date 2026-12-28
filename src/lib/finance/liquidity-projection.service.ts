import {
  endOfCalendarDay,
  formatCalendarDate,
  parseCalendarDate,
  parseDateOnly,
  startOfCalendarDay,
} from '@/lib/calendar-dates';
import { formatLoanDueYmd } from '@/lib/finance/loan-schedule';
import { toStoredPaymentPlanWrite } from '@/lib/finance/card-payment-plan-scope';
import {
  describePlannedOverDebt,
  exposedAnnualRate,
  exposedMinimumDue,
  statementFigureInput,
  type CardObligationBreakdownRow,
} from '@/lib/finance/card-period-obligation';
import {
  cuotasForStatement,
  loadDatedCuotas,
  loadRegisteredInstallments,
  NO_STATEMENT_CUOTAS,
  type StatementCuotas,
} from '@/lib/finance/card-statement-cuotas';
import { getCardPeriodObligation } from '@/lib/finance/card-period-surfaces';
import prisma from '@/lib/prisma';
import { PaymentMethodType, FortnightPeriod } from '@/generated/prisma/client';
import type { OwnerFilter } from '@/lib/server/get-owner-context';
import {
  buildCardObligationsFromLedger,
  loadCreditCardActivityLedger,
  resolveCreditCardStatementWindow,
  resolveImportedMinimumPaymentForStatementWindow,
  resolveImportedTotalDueForStatementWindow,
  resolveStatementImportForStatementWindow,
  type CardObligationFromLedgerInput,
  type StatementImportRow,
} from '@/lib/finance/credit-card-statement.service';
import { derivePlannerStatus } from '@/lib/finance/card-planner-obligation';
import type { PlannerCardPaymentStatusUi } from '@/lib/finance/card-statement-obligation';
import {
  getEffectiveCreditLimit,
  isFundingWalletType,
} from '@/lib/finance/wallet-accounting';
import {
  collectLiquidityProjectionTimeline,
} from '@/lib/finance/liquidity-projection-events';
import {
  buildMonthDebtItems,
  type MonthDebtItem,
  monthDebtItemsTotal,
} from '@/lib/finance/liquidity-month-debt-items';
import {
  buildMonthKeyRange,
  compareMonthKeys,
} from '@/lib/finance/liquidity-chart-range';
import {
  toLiquidityPanel,
  type LiquidityPanelResponse,
} from '@/lib/finance/liquidity-panel-view';
import { loadHistoricalOutstandingByMonth } from '@/lib/finance/liquidity-outstanding-debt.service';
import {
  addDaysUtc,
  compareUtcDateOnly,
  DEFAULT_PROJECTION_HORIZON_DAYS,
  LIQUIDITY_MAX_CYCLES_PER_CARD_GROUP,
  LIQUIDITY_PROJECTION_ASSUMPTIONS_ES,
  advanceStatementCursor,
  monthScheduledDebtTotal,
  toUtcDateOnlyString,
} from '@/lib/finance/liquidity-projection';
import { DomainError } from '@/lib/finance/domain-error';

export type LiquidityObligationSource =
  | 'credit_card_statement'
  | 'unpaid_expense'
  | 'expense_template'
  | 'loan_payment';

export type LiquidityObligationItem = {
  source: LiquidityObligationSource;
  wallet_id: number;
  wallet_name: string;
  wallet_type: string;
  statement_start: string;
  statement_end: string;
  statement_due_date: string;
  last_statement_balance: number;
  payments_applied_to_statement: number;
  next_due_payment: number;
  /** Part of `next_due_payment` that is cuotas, not registered charges. */
  cuotas_due?: number;
  /** Part of `cuotas_due` that also has its own debt track (MSI purchases and plans). */
  tracked_cuotas_due?: number;
  /** Pending installment plan cuotas of the statement, inside its amount. */
  plan_cuotas_due?: number;
  minimum_payment?: number | null;
  apr_annual?: number | null;
  cat_annual?: number | null;
  stress_adjustment?: number;
  expense_id?: number;
  expense_description?: string;
  expense_template_id?: number;
  template_name?: string;
  loan_payment_id?: number;
  loan_id?: number;
  loan_name?: string;
  lender?: string;
  payment_source?: string;
  is_estimate?: boolean;
  fortnight_id?: number;
  planned_fortnight_payment?: number | null;
  payments_applied_to_fortnight?: number;
  remaining_planner_amount?: number;
  planner_status?: PlannerCardPaymentStatusUi;
  /** Slice of `next_due_payment` above recorded debt. Absent at or below the debt. */
  breakdown?: CardObligationBreakdownRow[];
  /** Set with the breakdown when this cycle has no statement import. */
  over_recorded_message?: string | null;
};

type CardCycleCashContext = {
  outstandingBalance: number;
  hasStatementImport: boolean;
};

export type LiquidityMilestone = {
  due_date: string;
  is_past_due: boolean;
  obligations: LiquidityObligationItem[];
  total_due: number;
  cumulative_due_through_date: number;
  funding_total: number;
  liquidity_headroom: number;
};

export type LiquidityProjectionSummary = {
  total_obligations_due_on_or_before_until: number;
  funding_total: number;
  expected_income_total_on_or_before_until: number;
  net_liquidity_versus_obligations: number;
  shortfall_versus_funding: number;
  first_cumulative_shortfall_date: string | null;
  net_liquidity_versus_obligations_including_income: number;
  shortfall_versus_funding_and_income: number;
  first_projected_shortfall_date: string | null;
  unresolved_card_obligation_count?: number;
  unresolved_card_obligations?: Array<{
    wallet_id: number;
    wallet_name: string;
    statement_due_date: string;
  }>;
};

export type LiquidityProjectionOptionsEcho = {
  stress_cycle_percent: number;
  include_unpaid_expenses: boolean;
  include_expense_templates: boolean;
};

export type LiquidityProjectionResult = {
  as_of: string;
  until: string;
  funding_wallets: Array<{
    id: number;
    name: string;
    type: string;
    balance: number;
  }>;
  milestones: LiquidityMilestone[];
  summary: LiquidityProjectionSummary;
  assumptions: readonly string[];
  options: LiquidityProjectionOptionsEcho;
  monthly_series: LiquidityMonthlySeriesItem[];
  projection_events: LiquidityProjectionEvent[];
  projection_tracks: LiquidityProjectionTrack[];
  card_utilization_summary: LiquidityCardUtilizationSummary;
};

export type GetLiquidityProjectionInput = {
  ownerFilter: OwnerFilter;
  asOf?: Date;
  until: Date;
  /** First month in chart series (YYYY-MM). Defaults to current month. */
  fromMonthKey?: string;
  omitZeroObligations?: boolean;
  /** 0–100: sobre periodos con estado cerrado en $0, añade % del gasto del ciclo actual en curso. */
  stressCyclePercent?: number;
  includeUnpaidExpenses?: boolean;
  includeExpenseTemplates?: boolean;
};

export type LiquidityMonthlySeriesItem = {
  month_key: string;
  msi_debt_total: number;
  installment_payment_total: number;
  loan_payment_total: number;
  expected_income_total: number;
  expense_template_total: number;
  other_debt_components_total: number;
  total_payments_due: number;
  remaining_payments_from_month: number;
  monthly_remaining: number;
  /** Total credit/store + loan balance outstanding at month-end. */
  outstanding_debt_total: number;
  debt_items: MonthDebtItem[];
};

export type LiquidityProjectionEvent = import('@/lib/finance/liquidity-projection-events').LiquidityProjectionEvent;
export type LiquidityProjectionTrack = import('@/lib/finance/liquidity-projection-events').LiquidityProjectionTrack;

export type LiquidityCardUtilizationRiskLevel =
  | 'safe'
  | 'danger'
  | 'unrated_no_limit';

export type LiquidityCardUtilizationItem = {
  card_id: number;
  card_name: string;
  card_type: string;
  used_amount: number;
  credit_limit: number | null;
  utilization_percent: number | null;
  risk_level: LiquidityCardUtilizationRiskLevel;
  is_danger: boolean;
};

export type LiquidityCardUtilizationSummary = {
  cards: LiquidityCardUtilizationItem[];
  dangerous_count: number;
  unrated_count: number;
};

const calendarGroupKey = (cutoff: number, due: number) => `${cutoff}-${due}`;

const mergeMilestoneMap = (
  target: Map<string, LiquidityObligationItem[]>,
  dueDate: string,
  items: LiquidityObligationItem[],
) => {
  const existing = target.get(dueDate);
  if (existing) {
    existing.push(...items);
  } else {
    target.set(dueDate, [...items]);
  }
};

const clampStressPercent = (n: number | undefined) => {
  if (n == null || Number.isNaN(n) || n <= 0) return 0;
  return Math.min(100, Math.round(n));
};

const endOfUtcDay = (until: Date) => endOfCalendarDay(formatCalendarDate(until));

const toMonthKeyUtc = (date: Date | string) => {
  const d =
    typeof date === 'string'
      ? parseCalendarDate(date.length === 7 ? `${date}-01` : date)
      : date;
  const ymd = formatCalendarDate(d);
  return ymd.slice(0, 7);
};

const mergeMoneyByMonthKey = (
  target: Map<string, number>,
  monthKey: string,
  amount: number,
) => {
  target.set(monthKey, (target.get(monthKey) ?? 0) + amount);
};

const collectExpectedIncomeByMonth = async (
  ownerFilter: OwnerFilter,
  asOf: Date,
  until: Date,
): Promise<Map<string, number>> => {
  const map = new Map<string, number>();
  const fortnights = await prisma.fortnight.findMany({
    where: {
      ...ownerFilter,
      end_date: { gte: asOf },
      start_date: { lte: endOfUtcDay(until) },
    },
    select: {
      id: true,
      period: true,
      start_date: true,
      end_date: true,
    },
  });

  const fortnightIds = fortnights.map((f) => f.id);
  const [registeredIncomes, registeredTemplateIncomes] =
    fortnights.length > 0
      ? await Promise.all([
          prisma.income.findMany({
            where: {
              ...ownerFilter,
              received_at: {
                gte: asOf,
                lte: endOfUtcDay(until),
              },
            },
            select: {
              amount: true,
              received_at: true,
            },
          }),
          prisma.income.findMany({
            where: {
              ...ownerFilter,
              fortnight_id: { in: fortnightIds },
              income_template_id: { not: null },
            },
            select: {
              fortnight_id: true,
              income_template_id: true,
            },
          }),
        ])
      : [
          [] as Array<{ amount: unknown; received_at: Date }>,
          [] as Array<{ fortnight_id: number; income_template_id: number | null }>,
        ];

  for (const income of registeredIncomes) {
    mergeMoneyByMonthKey(
      map,
      toMonthKeyUtc(income.received_at),
      Number(income.amount),
    );
  }

  const existingTemplateKey = new Set(
    registeredTemplateIncomes.map(
      (row) => `${row.fortnight_id}-${row.income_template_id}`,
    ),
  );

  for (const fn of fortnights) {
    const appliesField =
      fn.period === FortnightPeriod.FIRST
        ? ('applies_first_fortnight' as const)
        : ('applies_second_fortnight' as const);

    const templates = await prisma.incomeTemplate.findMany({
      where: {
        ...ownerFilter,
        active: true,
        [appliesField]: true,
      },
      select: {
        id: true,
        suggested_amount: true,
      },
    });

    for (const template of templates) {
      const key = `${fn.id}-${template.id}`;
      if (existingTemplateKey.has(key)) continue;
      const amount = Number(template.suggested_amount ?? 0);
      if (amount <= 0) continue;
      mergeMoneyByMonthKey(map, toMonthKeyUtc(fn.end_date), amount);
    }
  }

  const payrollDeductions = await prisma.loanPayment.findMany({
    where: {
      due_date: {
        gte: parseDateOnly(formatCalendarDate(asOf)),
        lte: parseDateOnly(formatCalendarDate(until)),
      },
      status: 'SCHEDULED',
      loan: {
        ...ownerFilter,
        status: 'ACTIVE',
        payment_source: 'PAYROLL_DEDUCTION',
      },
    },
    select: {
      amount: true,
      due_date: true,
    },
  });

  for (const deduction of payrollDeductions) {
    mergeMoneyByMonthKey(
      map,
      formatLoanDueYmd(deduction.due_date).slice(0, 7),
      -Number(deduction.amount),
    );
  }

  return map;
};

const collectLoanPaymentObligations = async (
  ownerFilter: OwnerFilter,
  asOf: Date,
  until: Date,
  untilStr: string,
  omitZero: boolean,
): Promise<Map<string, LiquidityObligationItem[]>> => {
  const out = new Map<string, LiquidityObligationItem[]>();
  const rows = await prisma.loanPayment.findMany({
    where: {
      due_date: {
        gte: parseDateOnly(formatCalendarDate(asOf)),
        lte: parseDateOnly(formatCalendarDate(until)),
      },
      status: 'SCHEDULED',
      loan: {
        ...ownerFilter,
        status: 'ACTIVE',
        payment_source: 'WALLET',
      },
    },
    include: {
      source_wallet: { select: { id: true, name: true, type: true } },
      loan: { select: { id: true, name: true, lender: true, payment_source: true } },
    },
    orderBy: [{ due_date: 'asc' }, { sequence: 'asc' }],
  });

  for (const row of rows) {
    const dueStr = formatLoanDueYmd(row.due_date);
    if (compareUtcDateOnly(dueStr, untilStr) > 0) continue;
    const amount = Number(row.amount);
    if (omitZero && amount === 0) continue;
    const wallet = row.source_wallet;
    if (!wallet || !isFundingWalletType(wallet.type)) continue;

    const item: LiquidityObligationItem = {
      source: 'loan_payment',
      wallet_id: wallet.id,
      wallet_name: wallet.name,
      wallet_type: wallet.type,
      statement_start: '',
      statement_end: dueStr,
      statement_due_date: dueStr,
      last_statement_balance: 0,
      payments_applied_to_statement: 0,
      next_due_payment: amount,
      loan_payment_id: row.id,
      loan_id: row.loan.id,
      loan_name: row.loan.name,
      lender: row.loan.lender,
      payment_source: row.loan.payment_source,
    };
    mergeMilestoneMap(out, dueStr, [item]);
  }

  return out;
};

const collectUnpaidFundingObligations = async (
  ownerFilter: OwnerFilter,
  fundingWalletIds: number[],
  asOfStr: string,
  untilStr: string,
  omitZero: boolean,
): Promise<Map<string, LiquidityObligationItem[]>> => {
  const out = new Map<string, LiquidityObligationItem[]>();
  if (fundingWalletIds.length === 0) return out;

  const rows = await prisma.expense.findMany({
    where: {
      ...ownerFilter,
      is_paid: false,
      wallet_id: { in: fundingWalletIds },
    },
    select: {
      id: true,
      description: true,
      amount: true,
      payment_date: true,
      wallet_id: true,
      fortnight: { select: { id: true, end_date: true } },
      wallet: { select: { id: true, name: true, type: true } },
    },
  });

  for (const row of rows) {
    const w = row.wallet;
    if (!w || !isFundingWalletType(w.type)) continue;
    const dueAt = row.payment_date ?? row.fortnight.end_date;
    const dueStr = toUtcDateOnlyString(dueAt);
    if (compareUtcDateOnly(dueStr, untilStr) > 0) continue;
    const amt = Number(row.amount);
    if (omitZero && amt === 0) continue;
    const item: LiquidityObligationItem = {
      source: 'unpaid_expense',
      wallet_id: w.id,
      wallet_name: w.name,
      wallet_type: w.type,
      statement_start: '',
      statement_end: '',
      statement_due_date: dueStr,
      last_statement_balance: 0,
      payments_applied_to_statement: 0,
      next_due_payment: amt,
      expense_id: row.id,
      expense_description: row.description,
      fortnight_id: row.fortnight.id,
    };
    mergeMilestoneMap(out, dueStr, [item]);
  }
  return out;
};

const collectTemplateObligations = async (
  ownerFilter: OwnerFilter,
  fundingWalletIds: number[],
  fundingById: Map<
    number,
    { name: string; type: PaymentMethodType }
  >,
  asOf: Date,
  until: Date,
  untilStr: string,
  omitZero: boolean,
): Promise<Map<string, LiquidityObligationItem[]>> => {
  const out = new Map<string, LiquidityObligationItem[]>();
  if (fundingWalletIds.length === 0) return out;

  const fortnights = await prisma.fortnight.findMany({
    where: {
      ...ownerFilter,
      end_date: { gte: asOf },
      start_date: { lte: endOfUtcDay(until) },
    },
    select: {
      id: true,
      period: true,
      end_date: true,
      start_date: true,
    },
  });

  if (fortnights.length === 0) return out;

  const fortnightIds = fortnights.map((f) => f.id);
  const existingTemplateExpenses = await prisma.expense.findMany({
    where: {
      fortnight_id: { in: fortnightIds },
      expense_template_id: { not: null },
    },
    select: { fortnight_id: true, expense_template_id: true },
  });
  const existingKey = new Set(
    existingTemplateExpenses.map(
      (e) => `${e.fortnight_id}-${e.expense_template_id}`,
    ),
  );

  for (const fn of fortnights) {
    const appliesField =
      fn.period === FortnightPeriod.FIRST
        ? ('applies_first_fortnight' as const)
        : ('applies_second_fortnight' as const);

    const templates = await prisma.expenseTemplate.findMany({
      where: {
        ...ownerFilter,
        active: true,
        [appliesField]: true,
        category_id: { not: null },
        wallet_id: { in: fundingWalletIds },
      },
      select: {
        id: true,
        name: true,
        suggested_amount: true,
        wallet_id: true,
      },
    });

    const dueStr = toUtcDateOnlyString(fn.end_date);
    if (compareUtcDateOnly(dueStr, untilStr) > 0) continue;

    for (const t of templates) {
      if (!t.wallet_id) continue;
      if (existingKey.has(`${fn.id}-${t.id}`)) continue;
      const amt =
        t.suggested_amount != null && Number(t.suggested_amount) > 0
          ? Number(t.suggested_amount)
          : 0.01;
      if (omitZero && amt === 0) continue;

      const wallet = fundingById.get(t.wallet_id);
      if (!wallet || !isFundingWalletType(wallet.type)) continue;

      const item: LiquidityObligationItem = {
        source: 'expense_template',
        wallet_id: t.wallet_id,
        wallet_name: wallet.name,
        wallet_type: wallet.type,
        statement_start: toUtcDateOnlyString(fn.start_date),
        statement_end: dueStr,
        statement_due_date: dueStr,
        last_statement_balance: 0,
        payments_applied_to_statement: 0,
        next_due_payment: amt,
        expense_template_id: t.id,
        template_name: t.name,
        is_estimate: true,
        fortnight_id: fn.id,
      };
      mergeMilestoneMap(out, dueStr, [item]);
    }
  }

  return out;
};

const planKey = (fortnightId: number, walletId: number): string =>
  `${fortnightId}:${walletId}`;

/**
 * A card whose fortnight plan is already paid should not re-enter the cash plan
 * as the full statement remainder. A higher fortnight plan replaces
 * `next_due_payment` on the same due date so the extra is one cash line.
 */
const annotateFortnightCardPlans = async (
  byDueDate: Map<string, LiquidityObligationItem[]>,
  ownerFilter: OwnerFilter,
  asOfStr: string,
  cardCycleContext: Map<string, CardCycleCashContext>,
) => {
  const cards: LiquidityObligationItem[] = [];
  for (const items of byDueDate.values()) {
    for (const item of items) {
      if (item.source === 'credit_card_statement' && item.statement_due_date) {
        cards.push(item);
      }
    }
  }
  if (cards.length === 0) return;

  const dueYmds = cards.map((item) => item.statement_due_date).sort();
  const fortnights = await prisma.fortnight.findMany({
    where: {
      ...ownerFilter,
      start_date: { lte: endOfCalendarDay(dueYmds[dueYmds.length - 1]!) },
      end_date: { gte: startOfCalendarDay(dueYmds[0]!) },
    },
    select: { id: true, start_date: true, end_date: true },
  });
  if (fortnights.length === 0) return;

  const fortnightFor = (ymd: string): number | undefined =>
    fortnights.find((row) => {
      const start = toUtcDateOnlyString(row.start_date);
      const end = toUtcDateOnlyString(row.end_date);
      return ymd >= start && ymd <= end;
    })?.id;

  const pairs = cards.flatMap((item) => {
    const fortnightId = fortnightFor(item.statement_due_date);
    return fortnightId == null ? [] : [{ item, fortnightId }];
  });
  if (pairs.length === 0) return;

  const fortnightIds = [...new Set(pairs.map((row) => row.fortnightId))];
  const walletIds = [...new Set(pairs.map((row) => row.item.wallet_id))];
  const [plans, payments] = await Promise.all([
    prisma.creditCardPaymentPlan.findMany({
      where: {
        ...ownerFilter,
        fortnight_id: { in: fortnightIds },
        credit_card_wallet_id: { in: walletIds },
      },
      select: {
        fortnight_id: true,
        credit_card_wallet_id: true,
        planned_amount: true,
      },
    }),
    prisma.creditCardPayment.findMany({
      where: {
        ...ownerFilter,
        credit_card_wallet_id: { in: walletIds },
        expense: { fortnight_id: { in: fortnightIds } },
      },
      select: {
        amount: true,
        credit_card_wallet_id: true,
        expense: { select: { fortnight_id: true } },
      },
    }),
  ]);

  const planByKey = new Map(
    plans.map((plan) => [
      planKey(plan.fortnight_id, plan.credit_card_wallet_id),
      Number(plan.planned_amount),
    ]),
  );
  const paidByKey = new Map<string, number>();
  for (const payment of payments) {
    const fortnightId = payment.expense?.fortnight_id;
    if (fortnightId == null) continue;
    const key = planKey(fortnightId, payment.credit_card_wallet_id);
    paidByKey.set(key, (paidByKey.get(key) ?? 0) + Number(payment.amount));
  }

  for (const { item, fortnightId } of pairs) {
    const plannedRaw = planByKey.get(planKey(fortnightId, item.wallet_id));
    const planned = plannedRaw != null && plannedRaw > 0 ? plannedRaw : null;
    if (planned == null) continue;
    // Payments of the statement count too, registered in the quincena or not.
    const paid = Math.max(
      paidByKey.get(planKey(fortnightId, item.wallet_id)) ?? 0,
      item.payments_applied_to_statement,
    );
    const remaining = Math.max(planned - paid, 0);
    item.planned_fortnight_payment = planned;
    item.payments_applied_to_fortnight = paid;
    item.remaining_planner_amount = remaining;
    if (remaining > item.next_due_payment) {
      const context = cardCycleContext.get(
        `${item.wallet_id}:${item.statement_due_date}`,
      );
      const detail = describePlannedOverDebt({
        planned,
        outstandingBalance: context?.outstandingBalance ?? 0,
        paymentsApplied: paid,
        hasStatementImport: context?.hasStatementImport === true,
      });
      item.next_due_payment = remaining;
      if (detail.breakdown.length > 0) {
        item.breakdown = detail.breakdown;
        item.over_recorded_message = detail.overRecordedMessage;
      } else {
        delete item.breakdown;
        delete item.over_recorded_message;
      }
    }
    item.planner_status = derivePlannerStatus({
      remainingPlannerAmount: remaining,
      paymentsAppliedToFortnight: paid,
      paymentsAppliedToStatement: item.payments_applied_to_statement,
      targetAmount: planned,
      visibleDueDate: item.statement_due_date,
      todayYmd: asOfStr,
    });
  }
};

const mergeAllMilestones = (
  primary: Map<string, LiquidityObligationItem[]>,
  extra: Map<string, LiquidityObligationItem[]>,
) => {
  for (const [date, items] of extra) {
    mergeMilestoneMap(primary, date, items);
  }
};

/** Milestones and running totals for the obligations. */
const buildMilestones = (
  byDueDate: Map<string, LiquidityObligationItem[]>,
  fundingTotal: number,
  cumulativeIncomeByMonth: Map<string, number>,
  asOfStr: string,
) => {
  const sortedDates = [...byDueDate.keys()].sort(compareUtcDateOnly);
  let cumulative = 0;
  const milestones: LiquidityMilestone[] = [];
  let firstShortfall: string | null = null;
  let firstProjectedShortfall: string | null = null;
  let minProjectedHeadroom: number | null = null;

  for (const dueDate of sortedDates) {
    const obligations = byDueDate.get(dueDate) ?? [];
    const totalDue = obligations.reduce((s, o) => s + o.next_due_payment, 0);
    cumulative += totalDue;
    const headroom = fundingTotal - cumulative;
    const dueMonthKey = toMonthKeyUtc(dueDate);
    const projectedHeadroom =
      fundingTotal + (cumulativeIncomeByMonth.get(dueMonthKey) ?? 0) - cumulative;
    if (firstShortfall === null && headroom < 0) {
      firstShortfall = dueDate;
    }
    if (firstProjectedShortfall === null && projectedHeadroom < 0) {
      firstProjectedShortfall = dueDate;
    }
    if (minProjectedHeadroom === null || projectedHeadroom < minProjectedHeadroom) {
      minProjectedHeadroom = projectedHeadroom;
    }
    milestones.push({
      due_date: dueDate,
      is_past_due: compareUtcDateOnly(dueDate, asOfStr) < 0,
      obligations,
      total_due: totalDue,
      cumulative_due_through_date: cumulative,
      funding_total: fundingTotal,
      liquidity_headroom: headroom,
    });
  }

  return {
    milestones,
    cumulative,
    firstShortfall,
    firstProjectedShortfall,
    minProjectedHeadroom,
  };
};

/**
 * Proyección de liquidez: efectivo/débito vs pagos a estado y, opcionalmente,
 * gastos impagos y huecos de plantillas por quincena.
 */
const computeLiquidityProjection = async (
  input: GetLiquidityProjectionInput,
): Promise<{
  projection: LiquidityProjectionResult;
  walletIconKeys: ReadonlyMap<number, string | null>;
  recordedMonthKeys: ReadonlySet<string>;
}> => {
  const asOf = input.asOf ?? new Date();
  const asOfStr = toUtcDateOnlyString(asOf);
  const untilStr = toUtcDateOnlyString(input.until);
  const currentMonthKey = asOfStr.slice(0, 7);
  const fromMonthKey = input.fromMonthKey ?? currentMonthKey;
  const toMonthKey = untilStr.slice(0, 7);

  if (compareMonthKeys(fromMonthKey, toMonthKey) > 0) {
    throw new DomainError('INVALID_HORIZON', 'El rango del gráfico es inválido: el mes inicial no puede ser posterior al final.');
  }

  if (compareUtcDateOnly(untilStr, asOfStr) < 0) {
    throw new DomainError('INVALID_HORIZON', 'La fecha "until" no puede ser anterior a "asOf" (comparación UTC).');
  }

  const omitZero = input.omitZeroObligations ?? true;
  const stressPct = clampStressPercent(input.stressCyclePercent);
  const includeUnpaid = input.includeUnpaidExpenses ?? true;
  const includeTemplates = input.includeExpenseTemplates ?? false;

  const [fundingWallets, creditCardsForProjection, creditCardsForUtilization, expectedIncomeByMonth, paymentPlans] = await Promise.all([
    prisma.wallet.findMany({
      where: {
        ...input.ownerFilter,
        active: true,
        include_in_liquidity: true,
        type: {
          in: [PaymentMethodType.CASH, PaymentMethodType.DEBIT_CARD],
        },
      },
      select: { id: true, name: true, type: true, amount: true },
      orderBy: { name: 'asc' },
    }),
    prisma.wallet.findMany({
      where: {
        ...input.ownerFilter,
        active: true,
        type: {
          in: [
            PaymentMethodType.CREDIT_CARD,
            PaymentMethodType.DEPARTMENT_STORE_CARD,
          ],
        },
        cutoff_day: { not: null },
        due_day: { not: null },
      },
      select: {
        id: true,
        name: true,
        type: true,
        amount: true,
        credit_limit: true,
        cutoff_day: true,
        due_day: true,
        minimum_payment: true,
        apr_annual: true,
        cat_annual: true,
      },
    }),
    prisma.wallet.findMany({
      where: {
        ...input.ownerFilter,
        active: true,
        type: {
          in: [
            PaymentMethodType.CREDIT_CARD,
            PaymentMethodType.DEPARTMENT_STORE_CARD,
          ],
        },
      },
      select: {
        id: true,
        name: true,
        type: true,
        amount: true,
        credit_limit: true,
        temporary_credit_limit: true,
        provider_icon_key: true,
      },
      orderBy: { name: 'asc' },
    }),
    collectExpectedIncomeByMonth(input.ownerFilter, asOf, input.until),
    prisma.creditCardPaymentPlan.findMany({
      where: { ...input.ownerFilter },
      select: {
        credit_card_wallet_id: true,
        planned_amount: true,
        declared_zero: true,
        scope: true,
        cycle_count: true,
        valid_until: true,
        anchor_statement_end: true,
        updated_at: true,
        created_at: true,
        fortnight: { select: { year: true, month: true, period: true } },
      },
    }),
  ]);

  const plansByCard = new Map<number, typeof paymentPlans>();
  for (const plan of paymentPlans) {
    const list = plansByCard.get(plan.credit_card_wallet_id) ?? [];
    list.push(plan);
    plansByCard.set(plan.credit_card_wallet_id, list);
  }

  const fundingTotal = fundingWallets.reduce(
    (sum, w) => sum + Number(w.amount),
    0,
  );
  const fundingIds = fundingWallets.map((w) => w.id);
  const fundingById = new Map(
    fundingWallets.map((w) => [
      w.id,
      { name: w.name, type: w.type as PaymentMethodType },
    ]),
  );
  const allCardIds = creditCardsForProjection.map((c) => c.id);

  const cardMeta = new Map(
    creditCardsForProjection.map((c) => [
      c.id,
      {
        name: c.name,
        type: c.type,
        cutoff_day: c.cutoff_day!,
        due_day: c.due_day!,
        minimum_payment:
          c.minimum_payment == null ? null : Number(c.minimum_payment),
        apr_annual: c.apr_annual == null ? null : Number(c.apr_annual),
        cat_annual: c.cat_annual == null ? null : Number(c.cat_annual),
      },
    ]),
  );

  const groups = new Map<string, number[]>();
  for (const card of creditCardsForProjection) {
    const key = calendarGroupKey(card.cutoff_day!, card.due_day!);
    const list = groups.get(key);
    if (list) {
      list.push(card.id);
    } else {
      groups.set(key, [card.id]);
    }
  }

  const ledgerRangeStart = addDaysUtc(asOf, -420);
  const ledgerRangeEnd = addDaysUtc(input.until, 150);

  const ledger =
    allCardIds.length > 0
      ? await loadCreditCardActivityLedger(
          allCardIds,
          input.ownerFilter,
          ledgerRangeStart,
          ledgerRangeEnd,
        )
      : { expenses: [], payments: [] };

  const [registeredInstallments, datedCuotas] = await Promise.all([
    loadRegisteredInstallments(input.ownerFilter, allCardIds),
    loadDatedCuotas(input.ownerFilter, allCardIds),
  ]);

  const statementImports: StatementImportRow[] =
    allCardIds.length > 0
      ? await prisma.creditCardStatementImport.findMany({
          where: { wallet_id: { in: allCardIds } },
          orderBy: { created_at: 'desc' },
          select: {
            wallet_id: true,
            total_due: true,
            minimum_payment: true,
            period_end: true,
            payment_due_date: true,
            created_at: true,
          },
        })
      : [];

  const cardOutstandingById = new Map(
    creditCardsForProjection.map((c) => [c.id, Number(c.amount)]),
  );

  const byDueDate = new Map<string, LiquidityObligationItem[]>();
  const cardCycleContext = new Map<string, CardCycleCashContext>();
  let unresolvedCardObligationCount = 0;
  const unresolvedCardObligations: Array<{
    wallet_id: number;
    wallet_name: string;
    statement_due_date: string;
  }> = [];

  for (const [, cardIds] of groups) {
    const head = cardMeta.get(cardIds[0]);
    if (!head) continue;

    let cursor = asOf;
    let allowOutstandingBalanceFallback = true;

    for (let i = 0; i < LIQUIDITY_MAX_CYCLES_PER_CARD_GROUP; i += 1) {
      const window = resolveCreditCardStatementWindow(
        cursor,
        head.cutoff_day,
        head.due_day,
      );
      const dueStr = toUtcDateOnlyString(window.statementDueDate);

      if (compareUtcDateOnly(dueStr, untilStr) > 0) {
        break;
      }

      const cuotasByCard = new Map<number, StatementCuotas>();
      // Real asOf for open-cycle estimates; future cursors must not invent dues.
      const asOfYmd = allowOutstandingBalanceFallback
        ? asOfStr
        : toUtcDateOnlyString(cursor);
      const ledgerCards: CardObligationFromLedgerInput[] = cardIds.map((id) => {
        const meta = cardMeta.get(id)!;
        const cuotas = cuotasForStatement({
          registered: registeredInstallments,
          dated: datedCuotas,
          walletId: id,
          window,
          cutoffDay: meta.cutoff_day,
          dueDay: meta.due_day,
          hasStatementImport:
            resolveStatementImportForStatementWindow(statementImports, id, window) != null,
        });
        cuotasByCard.set(id, cuotas);
        return {
          cuotas,
          walletId: id,
          walletName: meta.name,
          walletType: meta.type,
          outstandingBalance: cardOutstandingById.get(id) ?? 0,
          cutoffDay: meta.cutoff_day,
          dueDay: meta.due_day,
          importedTotalDue: resolveImportedTotalDueForStatementWindow(
            statementImports,
            id,
            window,
          ),
        };
      });

      const breakdowns = buildCardObligationsFromLedger(
        ledgerCards,
        window,
        ledger.expenses,
        ledger.payments,
        asOfYmd,
        { allowOutstandingBalanceFallback },
      );

      const statementStart = toUtcDateOnlyString(window.statementStart);
      const statementEnd = toUtcDateOnlyString(window.statementEnd);

      const chunk: LiquidityObligationItem[] = [];
      for (const id of cardIds) {
        const meta = cardMeta.get(id);
        const row = breakdowns.get(id);
        if (!meta || !row) continue;

        const statementMinimum = resolveImportedMinimumPaymentForStatementWindow(
          statementImports,
          id,
          window,
        );
        const persistedMinimum = meta.minimum_payment;
        const source = row.obligation_amount_source;
        const statementPayoff =
          row.statement_payoff !== undefined
            ? row.statement_payoff
            : source === 'import' ||
                source === 'ledger' ||
                source === 'scheduled_calendar' ||
                source === 'projection'
              ? row.next_due_payment
              : null;
        const periodObligation = getCardPeriodObligation({
          outstandingBalance: cardOutstandingById.get(id) ?? 0,
          dueInPeriod: true,
          ...statementFigureInput({
            source,
            payoff: statementPayoff,
            paymentsApplied: row.payments_applied_to_statement,
          }),
          statementIsEstimate:
            source === 'ledger' ||
            source === 'projection' ||
            row.is_estimate === true,
          statementMinimum,
          persistedMinimum,
          planWrites: (plansByCard.get(id) ?? []).map((plan) =>
            toStoredPaymentPlanWrite(plan),
          ),
          cycle: {
            statementEnd,
            statementDueDate: dueStr,
          },
          cutoffDay: meta.cutoff_day,
          dueDay: meta.due_day,
          paymentsApplied: row.payments_applied_to_statement,
          hasStatementImport: source === 'import',
        });

        if (periodObligation.confidence === 'missing') {
          unresolvedCardObligationCount += 1;
          unresolvedCardObligations.push({
            wallet_id: id,
            wallet_name: meta.name,
            statement_due_date: dueStr,
          });
          continue;
        }

        let nextDue = periodObligation.amount ?? row.next_due_payment;
        // An imported or captured amount is one figure; only sums of cuotas are split.
        const cuotas =
          source === 'import' || periodObligation.basis === 'planned_override'
            ? NO_STATEMENT_CUOTAS
            : (cuotasByCard.get(id) ?? NO_STATEMENT_CUOTAS);
        const planCuotasDue = cuotasByCard.get(id)?.pendingPlan ?? 0;
        const cuotasDue = Math.min(cuotas.projected + cuotas.dated, nextDue);
        const trackedCuotasDue = Math.min(cuotas.projected + cuotas.pendingPlan, nextDue);
        let stressAdj = 0;
        if (
          stressPct > 0 &&
          row.last_statement_balance === 0 &&
          row.current_cycle_purchases > 0
        ) {
          stressAdj = row.current_cycle_purchases * (stressPct / 100);
          nextDue += stressAdj;
        }

        if (omitZero && nextDue === 0) continue;

        const overDebt =
          periodObligation.breakdown != null &&
          periodObligation.breakdown.length > 0
            ? {
                breakdown: periodObligation.breakdown,
                over_recorded_message:
                  periodObligation.overRecordedMessage ?? null,
              }
            : {};

        cardCycleContext.set(`${id}:${dueStr}`, {
          outstandingBalance: cardOutstandingById.get(id) ?? 0,
          hasStatementImport: source === 'import',
        });

        chunk.push({
          source: 'credit_card_statement',
          wallet_id: id,
          wallet_name: meta.name,
          wallet_type: meta.type,
          statement_start: statementStart,
          statement_end: statementEnd,
          statement_due_date: dueStr,
          last_statement_balance: row.last_statement_balance,
          payments_applied_to_statement: row.payments_applied_to_statement,
          next_due_payment: nextDue,
          ...(cuotasDue > 0 ? { cuotas_due: cuotasDue } : {}),
          ...(trackedCuotasDue > 0 ? { tracked_cuotas_due: trackedCuotasDue } : {}),
          ...(planCuotasDue > 0 ? { plan_cuotas_due: planCuotasDue } : {}),
          minimum_payment: exposedMinimumDue({
            statementMinimum,
            persistedMinimum,
          }),
          apr_annual: exposedAnnualRate(meta.apr_annual),
          cat_annual: exposedAnnualRate(meta.cat_annual),
          ...(row.is_estimate ? { is_estimate: true } : {}),
          ...(stressAdj > 0 ? { stress_adjustment: stressAdj } : {}),
          ...overDebt,
        });
      }

      if (chunk.length > 0) {
        mergeMilestoneMap(byDueDate, dueStr, chunk);
      }

      const nextCursor = advanceStatementCursor(window);
      if (nextCursor.getTime() <= cursor.getTime()) {
        break;
      }
      cursor = nextCursor;
      // Only the current statement window may fall back to today's wallet debt.
      allowOutstandingBalanceFallback = false;
    }
  }

  await annotateFortnightCardPlans(
    byDueDate,
    input.ownerFilter,
    asOfStr,
    cardCycleContext,
  );

  if (includeUnpaid) {
    const unpaidMap = await collectUnpaidFundingObligations(
      input.ownerFilter,
      fundingIds,
      asOfStr,
      untilStr,
      omitZero,
    );
    mergeAllMilestones(byDueDate, unpaidMap);
  }

  const loanMap = await collectLoanPaymentObligations(
    input.ownerFilter,
    asOf,
    input.until,
    untilStr,
    omitZero,
  );
  mergeAllMilestones(byDueDate, loanMap);

  if (includeTemplates) {
    const tplMap = await collectTemplateObligations(
      input.ownerFilter,
      fundingIds,
      fundingById,
      asOf,
      input.until,
      untilStr,
      omitZero,
    );
    mergeAllMilestones(byDueDate, tplMap);
  }

  const monthKeys = buildMonthKeyRange(fromMonthKey, toMonthKey);
  const timeline = await collectLiquidityProjectionTimeline(
    input.ownerFilter,
    asOf,
    untilStr,
    monthKeys,
  );
  const msiData = { paymentsByMonth: timeline.installmentPaymentsByMonth };
  const payrollPaymentsByMonth = timeline.payrollPaymentsByMonth;
  const projectionEvents = timeline.events;
  const projectionTracks = timeline.tracks;
  const cumulativeIncomeByMonth = new Map<string, number>();
  let cumulativeIncome = 0;
  for (const monthKey of monthKeys) {
    cumulativeIncome += expectedIncomeByMonth.get(monthKey) ?? 0;
    cumulativeIncomeByMonth.set(monthKey, cumulativeIncome);
  }
  const expectedIncomeTotal = cumulativeIncome;

  const { milestones, cumulative, firstShortfall, firstProjectedShortfall } = buildMilestones(
    byDueDate,
    fundingTotal,
    cumulativeIncomeByMonth,
    asOfStr,
  );

  const summary: LiquidityProjectionSummary = {
    total_obligations_due_on_or_before_until: cumulative,
    funding_total: fundingTotal,
    expected_income_total_on_or_before_until: expectedIncomeTotal,
    net_liquidity_versus_obligations: fundingTotal - cumulative,
    shortfall_versus_funding: Math.max(0, cumulative - fundingTotal),
    first_cumulative_shortfall_date: firstShortfall,
    net_liquidity_versus_obligations_including_income:
      fundingTotal + expectedIncomeTotal - cumulative,
    shortfall_versus_funding_and_income: Math.max(
      0,
      cumulative - (fundingTotal + expectedIncomeTotal),
    ),
    first_projected_shortfall_date: firstProjectedShortfall,
    unresolved_card_obligation_count: unresolvedCardObligationCount,
    unresolved_card_obligations: unresolvedCardObligations,
  };

  const debtByMonth = new Map<
    string,
    {
      msi_debt_total: number;
      loan_payment_total: number;
      expense_template_total: number;
      other_debt_components_total: number;
    }
  >();
  for (const key of monthKeys) {
    debtByMonth.set(key, {
      msi_debt_total: 0,
      loan_payment_total: 0,
      expense_template_total: 0,
      other_debt_components_total: 0,
    });
  }

  for (const m of milestones) {
    const monthKey = toMonthKeyUtc(m.due_date);
    const monthRow = debtByMonth.get(monthKey);
    if (!monthRow) continue;
    for (const o of m.obligations) {
      if (o.source === 'credit_card_statement') {
        // Tracked cuotas are added below with installment_payment_total.
        monthRow.msi_debt_total += o.next_due_payment - (o.tracked_cuotas_due ?? 0);
        continue;
      }
      if (o.source === 'loan_payment') {
        monthRow.loan_payment_total += o.next_due_payment;
        continue;
      }
      if (o.source === 'expense_template') {
        monthRow.expense_template_total += o.next_due_payment;
        continue;
      }
      monthRow.other_debt_components_total += o.next_due_payment;
    }
  }

  const walletIconKeys = new Map(
    creditCardsForUtilization.map((card) => [card.id, card.provider_icon_key]),
  );
  const debtItemsByMonth = buildMonthDebtItems(
    monthKeys,
    milestones,
    projectionTracks,
    timeline.payrollLineItems,
    walletIconKeys,
  );

  const monthly_series: LiquidityMonthlySeriesItem[] = monthKeys.map((month_key) => {
    const monthDebt = debtByMonth.get(month_key) ?? {
      msi_debt_total: 0,
      loan_payment_total: 0,
      expense_template_total: 0,
      other_debt_components_total: 0,
    };
    const installment_payment_total = msiData.paymentsByMonth.get(month_key) ?? 0;
    const expected_income_total = expectedIncomeByMonth.get(month_key) ?? 0;
    const total_payments_due =
      monthDebt.msi_debt_total +
      installment_payment_total +
      monthDebt.loan_payment_total +
      monthDebt.expense_template_total +
      monthDebt.other_debt_components_total;
    const monthly_remaining = expected_income_total - total_payments_due;

    return {
      month_key,
      msi_debt_total: monthDebt.msi_debt_total,
      installment_payment_total,
      loan_payment_total: monthDebt.loan_payment_total,
      expected_income_total,
      expense_template_total: monthDebt.expense_template_total,
      other_debt_components_total: monthDebt.other_debt_components_total,
      total_payments_due,
      remaining_payments_from_month: 0,
      monthly_remaining,
      outstanding_debt_total: 0,
      debt_items: debtItemsByMonth.get(month_key) ?? [],
    };
  });

  const historicalByMonth = await loadHistoricalOutstandingByMonth(
    input.ownerFilter,
    monthKeys,
    asOfStr,
  );

  for (const month of monthly_series) {
    const historical = historicalByMonth.get(month.month_key);
    if (historical) {
      month.debt_items = historical.debt_items;
      month.outstanding_debt_total = historical.outstanding_debt_total;
      if (compareMonthKeys(month.month_key, currentMonthKey) < 0) {
        month.total_payments_due = historical.payments_due_total;
        month.monthly_remaining = month.expected_income_total - historical.payments_due_total;
      }
      continue;
    }
    month.outstanding_debt_total = monthDebtItemsTotal(month.debt_items);
  }

  let remainingFromMonth = 0;
  for (let i = monthly_series.length - 1; i >= 0; i -= 1) {
    const monthKey = monthly_series[i]!.month_key;
    remainingFromMonth +=
      monthScheduledDebtTotal(monthly_series[i]!) +
      (payrollPaymentsByMonth.get(monthKey) ?? 0);
    monthly_series[i]!.remaining_payments_from_month = remainingFromMonth;
  }

  const utilizationCards: LiquidityCardUtilizationItem[] = creditCardsForUtilization.map((card) => {
    const usedAmount = Math.max(
      Number(card.amount ?? 0),
      0,
    );
    const effectiveCap = getEffectiveCreditLimit({
      credit_limit: card.credit_limit,
      temporary_credit_limit: card.temporary_credit_limit,
    });
    const creditLimitRaw = effectiveCap ?? 0;
    const hasLimit = Number.isFinite(creditLimitRaw) && creditLimitRaw > 0;
    if (!hasLimit) {
      return {
        card_id: card.id,
        card_name: card.name,
        card_type: card.type,
        used_amount: usedAmount,
        credit_limit: null,
        utilization_percent: null,
        risk_level: 'unrated_no_limit',
        is_danger: false,
      };
    }

    const utilization = (usedAmount / creditLimitRaw) * 100;
    const isDanger = utilization > 80;
    return {
      card_id: card.id,
      card_name: card.name,
      card_type: card.type,
      used_amount: usedAmount,
      credit_limit: creditLimitRaw,
      utilization_percent: utilization,
      risk_level: isDanger ? 'danger' : 'safe',
      is_danger: isDanger,
    };
  });

  const card_utilization_summary: LiquidityCardUtilizationSummary = {
    cards: utilizationCards,
    dangerous_count: utilizationCards.filter((card) => card.is_danger).length,
    unrated_count: utilizationCards.filter(
      (card) => card.risk_level === 'unrated_no_limit',
    ).length,
  };

  const extraAssumptions: string[] = [];
  if (includeUnpaid) {
    extraAssumptions.push(
      'Gastos impagos: se usan billeteras efectivo/débito; la fecha es payment_date si existe, si no el fin de la quincena.',
    );
  }
  if (includeTemplates) {
    extraAssumptions.push(
      'Plantillas: solo quincenas ya creadas sin gasto generado para esa plantilla; montos sugeridos son estimaciones.',
    );
  }
  if (stressPct > 0) {
    extraAssumptions.push(
      `Escenario de estrés: +${stressPct}% del gasto del ciclo en curso cuando el estado cerrado va en $0 (solo tarjetas).`,
    );
  }

  const projection: LiquidityProjectionResult = {
    as_of: asOfStr,
    until: untilStr,
    funding_wallets: fundingWallets.map((w) => ({
      id: w.id,
      name: w.name,
      type: w.type,
      balance: Number(w.amount),
    })),
    milestones,
    summary,
    assumptions: [...LIQUIDITY_PROJECTION_ASSUMPTIONS_ES, ...extraAssumptions],
    options: {
      stress_cycle_percent: stressPct,
      include_unpaid_expenses: includeUnpaid,
      include_expense_templates: includeTemplates,
    },
    monthly_series,
    projection_events: projectionEvents,
    projection_tracks: projectionTracks,
    card_utilization_summary,
  };
  return { projection, walletIconKeys, recordedMonthKeys: new Set(historicalByMonth.keys()) };
};

export const getLiquidityProjection = async (
  input: GetLiquidityProjectionInput,
): Promise<LiquidityProjectionResult> => (await computeLiquidityProjection(input)).projection;

/** The same projection, reduced to what the Análisis screen reads. */
export const getLiquidityPanel = async (
  input: GetLiquidityProjectionInput,
): Promise<{ projection: LiquidityProjectionResult; panel: LiquidityPanelResponse }> => {
  const { projection, walletIconKeys, recordedMonthKeys } =
    await computeLiquidityProjection(input);
  return { projection, panel: toLiquidityPanel(projection, walletIconKeys, recordedMonthKeys) };
};

export const defaultLiquidityUntilFromAsOf = (asOf = new Date()): Date =>
  addDaysUtc(asOf, DEFAULT_PROJECTION_HORIZON_DAYS);

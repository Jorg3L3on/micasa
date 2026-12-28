import { latestRegisteredCuotas } from '@/lib/finance/card-statement-cuotas';
import { formatCalendarDate, parseCalendarDate, ymdForDayInMonth } from '@/lib/calendar-dates';
import { formatLoanDueYmd } from '@/lib/finance/loan-schedule';
import { resolveCreditCardStatementWindow } from '@/lib/finance/credit-card-statement.service';
import {
  compareUtcDateOnly,
  toUtcDateOnlyString,
} from '@/lib/finance/liquidity-projection';
import { logFinanceEvent } from '@/lib/observability/finance-log';
import prisma from '@/lib/prisma';
import type { OwnerFilter } from '@/lib/server/get-owner-context';
import type { PayrollDebtLineItem } from '@/lib/finance/liquidity-month-debt-items';

export type LiquidityProjectionEventType = 'loan_payoff' | 'msi_complete';

export type LiquidityProjectionEvent = {
  event_type: LiquidityProjectionEventType;
  event_date: string;
  month_key: string;
  title: string;
  subtitle: string;
  loan_id?: number;
  expense_id?: number;
  installment_plan_id?: number;
  wallet_id?: number;
  wallet_name?: string;
  amount?: number;
};

export type LiquidityProjectionTrackKind = 'loan' | 'msi' | 'installment_plan';

/** One loan inside a lender track, with its own remaining schedule. */
export type LiquidityLoanContract = {
  loan_id: number;
  name: string;
  is_payroll: boolean;
  schedule: Array<{ month_key: string; amount: number; due_date: string }>;
};

export type LiquidityProjectionTrack = {
  id: string;
  kind: LiquidityProjectionTrackKind;
  title: string;
  subtitle: string;
  start_month_key: string;
  end_month_key: string;
  finishes_in_horizon: boolean;
  monthly_amount: number;
  /** Installment amounts by month; used to compute remaining balance curves. */
  schedule: Array<{ month_key: string; amount: number; due_date?: string }>;
  loan_id?: number;
  expense_id?: number;
  installment_plan_id?: number;
  wallet_id?: number;
  wallet_name?: string;
  lender_name?: string;
  lender_icon_key?: string | null;
  /** Loan tracks only: each contract the lender row groups. */
  contracts?: LiquidityLoanContract[];
};

export type LiquidityProjectionTimeline = {
  events: LiquidityProjectionEvent[];
  tracks: LiquidityProjectionTrack[];
  installmentPaymentsByMonth: Map<string, number>;
  payrollPaymentsByMonth: Map<string, number>;
  payrollLineItems: PayrollDebtLineItem[];
};

const toMonthKey = (ymd: string) => ymd.slice(0, 7);

export const compareMonthKeys = (a: string, b: string): number => a.localeCompare(b);

const monthKeyFromOffset = (baseMonthKey: string, offsetMonths: number): string => {
  let [year, month] = baseMonthKey.split('-').map(Number);
  month += offsetMonths;
  while (month > 12) {
    month -= 12;
    year += 1;
  }
  while (month < 1) {
    month += 12;
    year -= 1;
  }
  return `${year}-${String(month).padStart(2, '0')}`;
};

const endOfMonthYmd = (monthKey: string): string => {
  const [year, month] = monthKey.split('-').map(Number);
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${year}-${String(month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
};

const emptyPaymentsByMonth = (monthKeys: string[]) => {
  const paymentsByMonth = new Map<string, number>();
  for (const key of monthKeys) {
    paymentsByMonth.set(key, 0);
  }
  return paymentsByMonth;
};

const emptyLoanTimeline = (monthKeys: string[]) => ({
  events: [] as LiquidityProjectionEvent[],
  tracks: [] as LiquidityProjectionTrack[],
  payrollPaymentsByMonth: emptyPaymentsByMonth(monthKeys),
  payrollLineItems: [] as PayrollDebtLineItem[],
});

const emptyInstallmentProjectionData = (monthKeys: string[]) => ({
  paymentsByMonth: emptyPaymentsByMonth(monthKeys),
  completionEvents: [] as LiquidityProjectionEvent[],
  tracks: [] as LiquidityProjectionTrack[],
});

const collectLoanTimeline = async (
  ownerFilter: OwnerFilter,
  asOfStr: string,
  untilStr: string,
  monthKeys: string[],
): Promise<{
  events: LiquidityProjectionEvent[];
  tracks: LiquidityProjectionTrack[];
  payrollPaymentsByMonth: Map<string, number>;
  payrollLineItems: PayrollDebtLineItem[];
}> => {
  const horizonStart = monthKeys[0] ?? toMonthKey(asOfStr);
  const horizonEnd = monthKeys[monthKeys.length - 1] ?? toMonthKey(untilStr);
  const asOf = parseCalendarDate(asOfStr);
  const monthKeySet = new Set(monthKeys);
  const payrollPaymentsByMonth = new Map<string, number>();
  for (const key of monthKeys) {
    payrollPaymentsByMonth.set(key, 0);
  }

  const loans = await prisma.loan.findMany({
    where: {
      ...ownerFilter,
      status: 'ACTIVE',
    },
    select: {
      id: true,
      name: true,
      lender: true,
      lender_id: true,
      lender_entity: { select: { name: true, provider_icon_key: true } },
      payment_amount: true,
      payment_source: true,
      payments: {
        where: { status: 'SCHEDULED' },
        orderBy: { due_date: 'asc' },
        select: { due_date: true, amount: true },
      },
    },
  });

  const events: LiquidityProjectionEvent[] = [];
  const tracks: LiquidityProjectionTrack[] = [];
  const payrollLineItems: PayrollDebtLineItem[] = [];

  const grouped = new Map<string, typeof loans>();
  for (const loan of loans) {
    if (loan.payments.length === 0) continue;
    const key =
      loan.lender_id != null ? `lender-${loan.lender_id}` : `loan-${loan.id}`;
    const rows = grouped.get(key) ?? [];
    rows.push(loan);
    grouped.set(key, rows);
  }

  for (const [groupKey, groupLoans] of grouped) {
    const scheduleByMonth = new Map<string, number>();
    let monthlyAmount = 0;
    let remainingCount = 0;
    let startMonth: string | null = null;
    let visibleEnd: string | null = null;
    let finishesInHorizon = false;
    const contracts: LiquidityLoanContract[] = [];

    for (const loan of groupLoans) {
      const firstDue = formatLoanDueYmd(loan.payments[0]!.due_date);
      const lastPayment = loan.payments[loan.payments.length - 1]!;
      const lastDue = formatLoanDueYmd(lastPayment.due_date);
      const lastMonth = toMonthKey(lastDue);
      const loanStart =
        compareMonthKeys(toMonthKey(firstDue), horizonStart) < 0
          ? horizonStart
          : toMonthKey(firstDue);
      const loanFinishes = monthKeySet.has(lastMonth);
      const loanEnd = loanFinishes
        ? lastMonth
        : compareMonthKeys(lastMonth, horizonEnd) < 0
          ? lastMonth
          : horizonEnd;

      if (compareMonthKeys(loanStart, horizonEnd) > 0) continue;
      if (compareMonthKeys(loanEnd, horizonStart) < 0) continue;

      const asOfYmd = formatCalendarDate(asOf);
      const remainingPayments = loan.payments.filter(
        (payment) => formatLoanDueYmd(payment.due_date) >= asOfYmd,
      );
      remainingCount += remainingPayments.length;
      monthlyAmount += Number(loan.payment_amount);
      startMonth =
        startMonth == null || compareMonthKeys(loanStart, startMonth) < 0
          ? loanStart
          : startMonth;
      visibleEnd =
        visibleEnd == null || compareMonthKeys(loanEnd, visibleEnd) > 0
          ? loanEnd
          : visibleEnd;
      finishesInHorizon = finishesInHorizon || loanFinishes;

      const isPayroll = loan.payment_source === 'PAYROLL_DEDUCTION';
      const contractSchedule: LiquidityLoanContract['schedule'] = [];
      for (const payment of remainingPayments) {
        const dueYmd = formatLoanDueYmd(payment.due_date);
        const monthKey = toMonthKey(dueYmd);
        const amount = Number(payment.amount);
        contractSchedule.push({ month_key: monthKey, amount, due_date: dueYmd });
        scheduleByMonth.set(monthKey, (scheduleByMonth.get(monthKey) ?? 0) + amount);
        if (isPayroll && monthKeySet.has(monthKey)) {
          payrollPaymentsByMonth.set(
            monthKey,
            (payrollPaymentsByMonth.get(monthKey) ?? 0) + amount,
          );
          payrollLineItems.push({
            month_key: monthKey,
            loan_id: loan.id,
            title: loan.name,
            subtitle: `Nómina · ${loan.lender}`,
            amount,
          });
        }
      }

      if (contractSchedule.length > 0) {
        contracts.push({
          loan_id: loan.id,
          name: loan.name,
          is_payroll: isPayroll,
          schedule: contractSchedule,
        });
      }

      if (loanFinishes && lastPayment.due_date >= asOf) {
        events.push({
          event_type: 'loan_payoff',
          event_date: lastDue,
          month_key: lastMonth,
          title: `Terminas de pagar ${loan.name}`,
          subtitle: isPayroll
            ? `Último descuento de nómina · ${loan.lender}`
            : `Última mensualidad con ${loan.lender}`,
          loan_id: loan.id,
          amount: Number(lastPayment.amount),
        });
      }
    }

    if (startMonth == null || visibleEnd == null || remainingCount === 0) {
      continue;
    }

    const firstLoan = groupLoans[0]!;
    const title =
      groupLoans.length === 1 ? firstLoan.name : firstLoan.lender;
    const subtitle =
      groupLoans.length === 1
        ? `${firstLoan.lender} · ${remainingCount} pago${remainingCount === 1 ? '' : 's'}`
        : `${groupLoans.length} contratos · ${remainingCount} pago${remainingCount === 1 ? '' : 's'}`;

    tracks.push({
      id: groupKey,
      kind: 'loan',
      title,
      subtitle,
      start_month_key: startMonth,
      end_month_key: visibleEnd,
      finishes_in_horizon: finishesInHorizon,
      monthly_amount: monthlyAmount,
      schedule: [...scheduleByMonth.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([month_key, amount]) => ({ month_key, amount })),
      loan_id: groupLoans.length === 1 ? firstLoan.id : undefined,
      lender_name: firstLoan.lender_entity?.name ?? firstLoan.lender,
      lender_icon_key: firstLoan.lender_entity?.provider_icon_key ?? null,
      contracts,
    });
  }

  return { events, tracks, payrollPaymentsByMonth, payrollLineItems };
};

export const collectInstallmentPlanProjectionData = async (
  ownerFilter: OwnerFilter,
  asOf: Date,
  monthKeys: string[],
): Promise<{
  paymentsByMonth: Map<string, number>;
  completionEvents: LiquidityProjectionEvent[];
  tracks: LiquidityProjectionTrack[];
}> => {
  const monthKeySet = new Set(monthKeys);
  const horizonStart = monthKeys[0] ?? toUtcDateOnlyString(asOf).slice(0, 7);
  const horizonEnd = monthKeys[monthKeys.length - 1] ?? horizonStart;
  const paymentsByMonth = emptyPaymentsByMonth(monthKeys);

  const completionEvents: LiquidityProjectionEvent[] = [];
  const tracks: LiquidityProjectionTrack[] = [];
  const asOfStr = toUtcDateOnlyString(asOf);

  let plans;
  try {
    plans = await prisma.creditCardInstallmentPlan.findMany({
      where: {
        ...ownerFilter,
        status: 'ACTIVE',
        credit_card_wallet: {
          active: true,
          type: { in: ['CREDIT_CARD', 'DEPARTMENT_STORE_CARD'] },
        },
      },
      include: {
        credit_card_wallet: { select: { id: true, name: true } },
        payments: {
          where: { status: 'SCHEDULED' },
          orderBy: { due_date: 'asc' },
          select: { due_date: true, amount: true },
        },
      },
    });
  } catch (error) {
    logFinanceEvent('warn', 'finance.liquidity_projection.installment_plan_collector_failed', {
      error: error instanceof Error ? error.message : String(error),
    });
    return { paymentsByMonth, completionEvents, tracks };
  }

  for (const plan of plans) {
    try {
      if (plan.payments.length === 0) continue;

      const firstDue = toUtcDateOnlyString(plan.payments[0]!.due_date);
      const lastPayment = plan.payments[plan.payments.length - 1]!;
      const lastDue = toUtcDateOnlyString(lastPayment.due_date);
      const lastMonth = toMonthKey(lastDue);
      const startMonth =
        compareMonthKeys(toMonthKey(firstDue), horizonStart) < 0
          ? horizonStart
          : toMonthKey(firstDue);
      const finishesInHorizon = monthKeySet.has(lastMonth);
      const visibleEnd = finishesInHorizon ? lastMonth : horizonEnd;
      const remainingCount = plan.payments.length;
      const schedule = plan.payments.map((payment) => {
        const dueDate = toUtcDateOnlyString(payment.due_date);
        return {
          month_key: toMonthKey(dueDate),
          amount: Number(payment.amount),
          due_date: dueDate,
        };
      });

      for (const payment of plan.payments) {
        const monthKey = toMonthKey(toUtcDateOnlyString(payment.due_date));
        if (!monthKeySet.has(monthKey)) continue;
        paymentsByMonth.set(
          monthKey,
          (paymentsByMonth.get(monthKey) ?? 0) + Number(payment.amount),
        );
      }

      if (compareMonthKeys(startMonth, horizonEnd) <= 0) {
        tracks.push({
          id: `installment-plan-${plan.id}`,
          kind: 'installment_plan',
          title: plan.name,
          subtitle: `${plan.credit_card_wallet.name} · ${remainingCount} mensualidad${remainingCount === 1 ? '' : 'es'}`,
          start_month_key: startMonth,
          end_month_key: visibleEnd,
          finishes_in_horizon: finishesInHorizon,
          monthly_amount: Number(plan.installment_amount),
          schedule,
          installment_plan_id: plan.id,
          wallet_id: plan.credit_card_wallet.id,
          wallet_name: plan.credit_card_wallet.name,
        });
      }

      if (!finishesInHorizon) continue;
      const eventDate = endOfMonthYmd(lastMonth);
      if (compareUtcDateOnly(eventDate, asOfStr) < 0) continue;

      completionEvents.push({
        event_type: 'msi_complete',
        event_date: eventDate,
        month_key: lastMonth,
        title: `Terminas de pagar ${plan.name}`,
        subtitle: `En ${plan.credit_card_wallet.name} · ${remainingCount} mensualidad${remainingCount === 1 ? '' : 'es'} restantes`,
        installment_plan_id: plan.id,
        wallet_id: plan.credit_card_wallet.id,
        wallet_name: plan.credit_card_wallet.name,
        amount: Number(lastPayment.amount),
      });
    } catch (error) {
      logFinanceEvent('warn', 'finance.liquidity_projection.installment_plan_skipped', {
        installment_plan_id: plan.id,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return { paymentsByMonth, completionEvents, tracks };
};

export const collectMsiProjectionData = async (
  ownerFilter: OwnerFilter,
  asOf: Date,
  monthKeys: string[],
): Promise<{
  paymentsByMonth: Map<string, number>;
  completionEvents: LiquidityProjectionEvent[];
  tracks: LiquidityProjectionTrack[];
}> => {
  const monthKeySet = new Set(monthKeys);
  const horizonStart = monthKeys[0] ?? toUtcDateOnlyString(asOf).slice(0, 7);
  const horizonEnd = monthKeys[monthKeys.length - 1] ?? horizonStart;
  const paymentsByMonth = new Map<string, number>();
  for (const key of monthKeys) {
    paymentsByMonth.set(key, 0);
  }

  const completionEvents: LiquidityProjectionEvent[] = [];
  const tracks: LiquidityProjectionTrack[] = [];
  const asOfStr = toUtcDateOnlyString(asOf);

  const cards = await prisma.wallet.findMany({
    where: {
      ...ownerFilter,
      type: { in: ['CREDIT_CARD', 'DEPARTMENT_STORE_CARD'] },
      active: true,
      cutoff_day: { not: null },
      due_day: { not: null },
    },
    select: { id: true, name: true, cutoff_day: true, due_day: true },
  });

  for (const card of cards) {
    const window = resolveCreditCardStatementWindow(
      asOf,
      card.cutoff_day!,
      card.due_day!,
    );
    const seYear = window.statementEnd.getUTCFullYear();
    const seMonth = window.statementEnd.getUTCMonth() + 1;
    const baseMonthKey = `${seYear}-${String(seMonth).padStart(2, '0')}`;

    const purchasesRaw = await prisma.expense.findMany({
      where: {
        ...ownerFilter,
        wallet_id: card.id,
        is_paid: true,
        credit_installment_current: { not: null },
        credit_installment_total: { not: null },
      },
      select: {
        id: true,
        description: true,
        amount: true,
        credit_installment_current: true,
        credit_installment_total: true,
        payment_date: true,
        created_at: true,
        installments_settled_at: true,
      },
    });
    const purchases = Array.isArray(purchasesRaw) ? purchasesRaw : [];

    for (const purchase of latestRegisteredCuotas(purchases)) {
      const current = purchase.credit_installment_current;
      const total = purchase.credit_installment_total;
      if (current == null || total == null || current >= total) continue;

      const remaining = total - current;
      const lastMonthKey = monthKeyFromOffset(baseMonthKey, remaining);
      const finishesInHorizon = monthKeySet.has(lastMonthKey);
      const visibleEnd = finishesInHorizon ? lastMonthKey : horizonEnd;
      const startMonth =
        compareMonthKeys(baseMonthKey, horizonStart) < 0 ? horizonStart : baseMonthKey;

      for (let i = 0; i <= remaining; i += 1) {
        const monthKey = monthKeyFromOffset(baseMonthKey, i);
        if (!monthKeySet.has(monthKey)) continue;
        paymentsByMonth.set(
          monthKey,
          (paymentsByMonth.get(monthKey) ?? 0) + Number(purchase.amount),
        );
      }

      if (compareMonthKeys(startMonth, horizonEnd) <= 0) {
        const description = purchase.description.trim() || 'Compra a meses';
        const schedule: Array<{ month_key: string; amount: number; due_date?: string }> = [];
        for (let i = 0; i <= remaining; i += 1) {
          const monthKey = monthKeyFromOffset(baseMonthKey, i);
          const dueDate = ymdForDayInMonth(monthKey, card.due_day!);
          schedule.push({
            month_key: monthKey,
            amount: Number(purchase.amount),
            ...(dueDate ? { due_date: dueDate } : {}),
          });
        }
        tracks.push({
          id: `msi-${purchase.id}`,
          kind: 'msi',
          title: description,
          subtitle: `${card.name} · ${remaining + 1} mensualidad${remaining === 0 ? '' : 'es'}`,
          start_month_key: startMonth,
          end_month_key: visibleEnd,
          finishes_in_horizon: finishesInHorizon,
          monthly_amount: Number(purchase.amount),
          schedule,
          expense_id: purchase.id,
          wallet_id: card.id,
          wallet_name: card.name,
        });
      }

      if (!finishesInHorizon) continue;
      const eventDate = endOfMonthYmd(lastMonthKey);
      if (compareUtcDateOnly(eventDate, asOfStr) < 0) continue;

      completionEvents.push({
        event_type: 'msi_complete',
        event_date: eventDate,
        month_key: lastMonthKey,
        title: `Terminas de pagar ${purchase.description.trim() || 'compra a meses'}`,
        subtitle: `En ${card.name} · ${remaining + 1} mensualidad${remaining === 0 ? '' : 'es'} restantes`,
        expense_id: purchase.id,
        wallet_id: card.id,
        wallet_name: card.name,
        amount: Number(purchase.amount),
      });
    }
  }

  return { paymentsByMonth, completionEvents, tracks };
};

export const collectLiquidityProjectionTimeline = async (
  ownerFilter: OwnerFilter,
  asOf: Date,
  untilStr: string,
  monthKeys: string[],
): Promise<LiquidityProjectionTimeline> => {
  const asOfStr = toUtcDateOnlyString(asOf);
  const [loanResult, msiResult, planResult] = await Promise.allSettled([
    collectLoanTimeline(ownerFilter, asOfStr, untilStr, monthKeys),
    collectMsiProjectionData(ownerFilter, asOf, monthKeys),
    collectInstallmentPlanProjectionData(ownerFilter, asOf, monthKeys),
  ]);

  const loanTimeline =
    loanResult.status === 'fulfilled'
      ? loanResult.value
      : (logFinanceEvent('warn', 'finance.liquidity_projection.loan_collector_failed', {
          error:
            loanResult.reason instanceof Error
              ? loanResult.reason.message
              : String(loanResult.reason),
        }),
        emptyLoanTimeline(monthKeys));

  const msiData =
    msiResult.status === 'fulfilled'
      ? msiResult.value
      : (logFinanceEvent('warn', 'finance.liquidity_projection.msi_collector_failed', {
          error:
            msiResult.reason instanceof Error
              ? msiResult.reason.message
              : String(msiResult.reason),
        }),
        emptyInstallmentProjectionData(monthKeys));

  const planData =
    planResult.status === 'fulfilled'
      ? planResult.value
      : (logFinanceEvent('warn', 'finance.liquidity_projection.installment_plan_collector_failed', {
          error:
            planResult.reason instanceof Error
              ? planResult.reason.message
              : String(planResult.reason),
        }),
        emptyInstallmentProjectionData(monthKeys));

  const installmentPaymentsByMonth = new Map(msiData.paymentsByMonth);
  for (const [key, amount] of planData.paymentsByMonth) {
    installmentPaymentsByMonth.set(
      key,
      (installmentPaymentsByMonth.get(key) ?? 0) + amount,
    );
  }

  const events = [
    ...loanTimeline.events,
    ...msiData.completionEvents,
    ...planData.completionEvents,
  ].sort((a, b) => compareUtcDateOnly(a.event_date, b.event_date));
  const tracks = [
    ...loanTimeline.tracks,
    ...msiData.tracks,
    ...planData.tracks,
  ].sort((a, b) => {
    const finishDiff = Number(b.finishes_in_horizon) - Number(a.finishes_in_horizon);
    if (finishDiff !== 0) return finishDiff;
    return compareMonthKeys(a.end_month_key, b.end_month_key);
  });

  return {
    events,
    tracks,
    installmentPaymentsByMonth,
    payrollPaymentsByMonth: loanTimeline.payrollPaymentsByMonth,
    payrollLineItems: loanTimeline.payrollLineItems,
  };
};

/** @deprecated Prefer collectLiquidityProjectionTimeline */
export const collectLiquidityProjectionEvents = async (
  ownerFilter: OwnerFilter,
  asOf: Date,
  untilStr: string,
  monthKeys: string[],
): Promise<LiquidityProjectionEvent[]> => {
  const timeline = await collectLiquidityProjectionTimeline(
    ownerFilter,
    asOf,
    untilStr,
    monthKeys,
  );
  return timeline.events;
};

export const collectLoanPayoffEvents = async (
  ownerFilter: OwnerFilter,
  asOfStr: string,
  untilStr: string,
): Promise<LiquidityProjectionEvent[]> => {
  const monthKeys = [toMonthKey(asOfStr), toMonthKey(untilStr)];
  const timeline = await collectLoanTimeline(ownerFilter, asOfStr, untilStr, monthKeys);
  return timeline.events;
};

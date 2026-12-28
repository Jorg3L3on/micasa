import { formatCalendarDate } from '@/lib/calendar-dates';
import type { Prisma } from '@/generated/prisma/client';
import prisma from '@/lib/prisma';
import type { OwnerFilter } from '@/lib/server/get-owner-context';
import { expenseEffectiveDate } from '@/lib/finance/expense-effective-date';
import type { TransactionRow } from '@/types/catalog';
import { whereExcludeCreditInstallments } from '@/lib/finance/expense-planning-scope';
import { parseFortnightPeriod } from '@/lib/finance/report-helpers';
import {
  buildFortnightWhereForReport,
  linkedCardPaymentExpenseIds,
  listCreditCardPaymentsForPlanning,
  mapCreditCardPaymentToTransactionRow,
  unionPaidAtRangeFromFortnights,
} from '@/lib/finance/planning-credit-card-payments';
import { getDuePaymentsForPlannerMonth } from '@/lib/finance/credit-card-statement.service';
import { listLoanPaymentsForPlannerMonth } from '@/lib/finance/loan.service';
import { mapPendingCardDuesToTransactionRows } from '@/lib/finance/planning-pending-card-payments';
import {
  linkedLoanPaymentExpenseIds,
  mapScheduledLoanPaymentsToTransactionRows,
} from '@/lib/finance/planning-loan-payments';

const decimalToNumber = (value: unknown): number => {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (
    typeof value === 'object' &&
    value != null &&
    'toNumber' in value &&
    typeof (value as { toNumber: () => number }).toNumber === 'function'
  ) {
    return (value as { toNumber: () => number }).toNumber();
  }
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};

export type ListPlanningTransactionsParams = {
  ownerFilter: OwnerFilter;
  month?: string | null;
  year?: string | null;
  period?: string | null;
  type?: string | null;
  isPaid?: boolean;
  excludeCreditInstallment: boolean;
  /** When set, skips re-resolving fortnights for the scoped month/period. */
  resolvedFortnightIds?: number[];
};

export const listPlanningTransactions = async (
  params: ListPlanningTransactionsParams,
): Promise<TransactionRow[]> => {
  const {
    ownerFilter,
    month,
    year,
    period,
    type,
    isPaid,
    excludeCreditInstallment,
    resolvedFortnightIds,
  } = params;

  let fortnightIds: number[] | undefined;
  if (resolvedFortnightIds !== undefined) {
    fortnightIds = resolvedFortnightIds;
  } else if (month || year || period) {
    const base: {
      month?: number;
      year?: number;
      period?: 'FIRST' | 'SECOND';
    } = {};
    if (month) base.month = parseInt(month, 10);
    if (year) base.year = parseInt(year, 10);
    const parsedPeriod = parseFortnightPeriod(period);
    if (parsedPeriod) base.period = parsedPeriod;

    const fortnights = await prisma.fortnight.findMany({
      where: { ...ownerFilter, ...base },
      select: { id: true },
    });
    fortnightIds = fortnights.map((f) => f.id);
    if (fortnightIds.length === 0) fortnightIds = [];
  }

  let expenseWhere: Prisma.ExpenseWhereInput = { ...ownerFilter };
  if (fortnightIds !== undefined) {
    expenseWhere.fortnight_id = { in: fortnightIds };
  }
  if (isPaid !== undefined) {
    expenseWhere.is_paid = isPaid;
  }
  if (excludeCreditInstallment) {
    expenseWhere = {
      AND: [expenseWhere, whereExcludeCreditInstallments()],
    };
  }

  const expenses = await prisma.expense.findMany({
    where: expenseWhere,
    include: {
      category: { select: { name: true, icon: true } },
      wallet: { select: { name: true, type: true } },
      lender_payment: { select: { id: true } },
    },
    orderBy: { created_at: 'desc' },
  });

  let cardPaymentsForPlanning: Awaited<
    ReturnType<typeof listCreditCardPaymentsForPlanning>
  > = [];
  let linkedCardPaymentExpenses = new Set<number>();
  let loanPaymentsForPlanning: Awaited<
    ReturnType<typeof listLoanPaymentsForPlannerMonth>
  >['first'] = [];
  let linkedLoanPaymentExpenses = new Set<number>();
  let pendingCardDueRows: TransactionRow[] = [];
  if (excludeCreditInstallment && type !== 'income') {
    const fnWhere = buildFortnightWhereForReport(
      ownerFilter,
      month,
      year,
      period,
    );
    if (fnWhere != null) {
      const planningFortnights = await prisma.fortnight.findMany({
        where: fnWhere as Prisma.FortnightWhereInput,
        select: { start_date: true, end_date: true },
      });
      const paidAtRange = unionPaidAtRangeFromFortnights(planningFortnights);
      cardPaymentsForPlanning = await listCreditCardPaymentsForPlanning(
        ownerFilter,
        paidAtRange,
      );
      linkedCardPaymentExpenses = linkedCardPaymentExpenseIds(
        cardPaymentsForPlanning,
      );
    }

    if (month && year) {
      const plannerYear = parseInt(year, 10);
      const plannerMonth = parseInt(month, 10);
      const resolvedPeriod = parseFortnightPeriod(period) ?? null;
      const { first, second } = await listLoanPaymentsForPlannerMonth(
        ownerFilter,
        plannerYear,
        plannerMonth,
      );
      const periodPayments =
        resolvedPeriod === 'FIRST'
          ? first
          : resolvedPeriod === 'SECOND'
            ? second
            : [...first, ...second];
      loanPaymentsForPlanning = periodPayments.filter(
        (payment) => payment.status === 'SCHEDULED',
      );
      linkedLoanPaymentExpenses = linkedLoanPaymentExpenseIds(
        loanPaymentsForPlanning,
      );

      if (isPaid !== true) {
        const cardDues = await getDuePaymentsForPlannerMonth(
          ownerFilter,
          plannerYear,
          plannerMonth,
        );
        const dueItems =
          resolvedPeriod === 'FIRST'
            ? cardDues.first
            : resolvedPeriod === 'SECOND'
              ? cardDues.second
              : [...cardDues.first, ...cardDues.second];
        pendingCardDueRows = mapPendingCardDuesToTransactionRows(dueItems);
      }
    }
  }

  const expenseTransactions = expenses
    .filter(
      (expense) =>
        !excludeCreditInstallment ||
        (!linkedCardPaymentExpenses.has(expense.id) &&
          !linkedLoanPaymentExpenses.has(expense.id)),
    )
    .map((expense) => {
      const paidAt =
        expense.is_paid && expense.payment_date != null
          ? formatCalendarDate(
              expense.payment_date instanceof Date
                ? expense.payment_date
                : new Date(expense.payment_date),
            )
          : null;
      return {
        id: expense.id,
        date: formatCalendarDate(expenseEffectiveDate(expense)),
        description: expense.description,
        amount: decimalToNumber(expense.amount),
        category: expense.category?.name ?? '',
        categoryIcon: expense.category?.icon ?? null,
        paymentMethod: expense.wallet?.name || 'Efectivo',
        wallet_id: expense.wallet_id ?? null,
        wallet_type: expense.wallet?.type ?? null,
        planning_row_kind: 'expense' as const,
        loan_payment_id: expense.loan_payment_id ?? null,
        lender_payment_id: expense.lender_payment?.id ?? null,
        type: 'expense' as const,
        is_paid: expense.is_paid,
        paid_at: paidAt,
        due_day: expense.due_day ?? null,
      };
    });

  const cardPaymentTransactions =
    isPaid === false
      ? []
      : cardPaymentsForPlanning.map(mapCreditCardPaymentToTransactionRow);

  const loanPaymentTransactions =
    isPaid === false
      ? []
      : mapScheduledLoanPaymentsToTransactionRows(loanPaymentsForPlanning);

  const incomeWhere: Record<string, unknown> = {
    ...ownerFilter,
    source: { not: '__OVERRIDE__' },
  };
  if (fortnightIds !== undefined) {
    incomeWhere.fortnight_id = { in: fortnightIds };
  }

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  incomeWhere.received_at = { lte: today };

  const incomes = await prisma.income.findMany({
    where: incomeWhere,
    orderBy: { received_at: 'desc' },
    include: {
      category: { select: { name: true, icon: true } },
      wallet: { select: { name: true } },
      income_template: {
        select: {
          category: { select: { name: true, icon: true } },
          wallet: { select: { name: true } },
        },
      },
    },
  });

  const incomeTransactions: TransactionRow[] = incomes.map((income) => {
    const category = income.category ?? income.income_template?.category;
    const dateValue = income.received_at || income.created_at;
    const dateStr =
      dateValue instanceof Date
        ? formatCalendarDate(dateValue)
        : formatCalendarDate(new Date(dateValue));
    return {
      id: income.id,
      date: dateStr,
      description: income.source ?? 'Ingreso',
      amount: decimalToNumber(income.amount),
      category: category?.name ?? '',
      categoryIcon: category?.icon ?? null,
      paymentMethod:
        income.wallet?.name ??
        income.income_template?.wallet?.name ??
        'Sin billetera',
      type: 'income' as const,
      is_paid: true,
      due_day: null,
    };
  });

  let combined: TransactionRow[] = [
    ...expenseTransactions,
    ...cardPaymentTransactions,
    ...pendingCardDueRows,
    ...loanPaymentTransactions,
    ...incomeTransactions,
  ];

  if (type === 'income' || type === 'expense') {
    combined = combined.filter((t) => t.type === type);
  }

  combined.sort((a, b) => b.date.localeCompare(a.date));

  return combined;
};

import {
  getCalendarFortnightRefForYmd,
  getFortnightYmdBounds,
} from '@/lib/fortnight-calendar';
import { estimateLoanPayoff } from '@/lib/finance/loan-payoff-estimate';
import {
  daysBetweenYmd,
  getLoanEndYmd,
  progressPct,
} from '@/lib/finance/loan-list-summary';
import type { LenderListItem } from '@/types/lenders';
import type {
  LoanListItem,
  LoanPaymentListItem,
  LoanStatusValue,
} from '@/types/loans';

/**
 * Pure figures behind the Préstamos page: one group per lender, the next
 * payments by quincena and what is paid each month. Dates are civil
 * YYYY-MM-DD strings.
 */

const roundMoney = (value: number): number => Math.round(value * 100) / 100;

const sum = <T,>(rows: readonly T[], pick: (row: T) => number): number =>
  roundMoney(rows.reduce((total, row) => total + pick(row), 0));

const byDue = (a: LoanPaymentListItem, b: LoanPaymentListItem): number =>
  a.dueDate.localeCompare(b.dueDate) || a.sequence - b.sequence;

/** Installments still to pay, in order. Skipped ones are owed but not planned. */
export const getScheduledPayments = (loan: LoanListItem): LoanPaymentListItem[] =>
  (loan.payments ?? []).filter((row) => row.status === 'SCHEDULED').sort(byDue);

export const isPayrollLoan = (loan: Pick<LoanListItem, 'paymentSource'>): boolean =>
  loan.paymentSource === 'PAYROLL_DEDUCTION';

export type LenderGroupNext = { date: string; amount: number; daysLeft: number };

export type LenderGroup = {
  key: string;
  lenderId: number | null;
  name: string;
  providerIconKey: string | null;
  lender: LenderListItem | null;
  /** Loans in the asked status. */
  loans: LoanListItem[];
  /** Paid-off loans of the same lender. */
  settledCount: number;
  remaining: number;
  paid: number;
  total: number;
  pct: number;
  overdueAmount: number;
  overdueCount: number;
  next: LenderGroupNext | null;
  endYmd: string | null;
  /** Every loan here is taken out of the salary. */
  payrollOnly: boolean;
  estimatedSavings: number;
  /** Amount "Pagar" covers now; 0 when nothing can be paid from a wallet. */
  payAmount: number;
};

export const NO_LENDER_KEY = 'none';
const lenderKey = (lenderId: number | null): string =>
  lenderId == null ? NO_LENDER_KEY : String(lenderId);

const buildGroup = (
  lender: LenderListItem | null,
  loans: LoanListItem[],
  settledCount: number,
  todayYmd: string,
): LenderGroup => {
  const scheduled = loans
    .filter((loan) => loan.status === 'ACTIVE')
    .flatMap(getScheduledPayments)
    .sort(byDue);
  const overdue = scheduled.filter((row) => row.dueDate < todayYmd);
  const nextDate = scheduled.find((row) => row.dueDate >= todayYmd)?.dueDate;
  const remaining = sum(loans, (loan) => loan.remainingAmount);
  const paid = sum(loans, (loan) => loan.paidAmount);
  const total = roundMoney(remaining + paid);
  const active = loans.some((loan) => loan.status === 'ACTIVE');
  return {
    key: lenderKey(lender?.id ?? null),
    lenderId: lender?.id ?? null,
    name: lender?.name ?? 'Sin prestamista',
    providerIconKey: lender?.providerIconKey ?? null,
    lender,
    loans: [...loans].sort(
      (a, b) => b.remainingAmount - a.remainingAmount || a.id - b.id,
    ),
    settledCount,
    remaining,
    paid,
    total,
    pct: progressPct(paid, total),
    overdueAmount: sum(overdue, (row) => row.amount),
    overdueCount: overdue.length,
    next: nextDate
      ? {
          date: nextDate,
          amount: sum(
            scheduled.filter((row) => row.dueDate === nextDate),
            (row) => row.amount,
          ),
          daysLeft: daysBetweenYmd(todayYmd, nextDate),
        }
      : null,
    endYmd: loans.reduce<string | null>((latest, loan) => {
      const end = getLoanEndYmd(loan);
      return end && (!latest || end > latest) ? end : latest;
    }, null),
    payrollOnly: loans.length > 0 && loans.every(isPayrollLoan),
    estimatedSavings: active
      ? sum(loans, (loan) => estimateLoanPayoff(loan).savings)
      : 0,
    payAmount: active && lender?.payWindow.canPay ? lender.payWindow.amount : 0,
  };
};

/** One group per lender with loans in `status`: overdue first, then by amount. */
export const groupLoansByLender = (
  lenders: readonly LenderListItem[],
  loans: readonly LoanListItem[],
  status: LoanStatusValue,
  todayYmd: string,
): LenderGroup[] => {
  const known = new Map(lenders.map((lender) => [lender.id, lender]));
  const rows = new Map<string, { lender: LenderListItem | null; all: LoanListItem[] }>();
  for (const loan of loans) {
    const lender = loan.lenderId == null ? null : (known.get(loan.lenderId) ?? null);
    const key = lenderKey(lender?.id ?? null);
    const row = rows.get(key) ?? { lender, all: [] };
    row.all.push(loan);
    rows.set(key, row);
  }
  return [...rows.values()]
    .map(({ lender, all }) => ({
      lender,
      picked: all.filter((loan) => loan.status === status),
      settled: all.filter((loan) => loan.status === 'PAID_OFF').length,
    }))
    .filter((row) => row.picked.length > 0)
    .map((row) => buildGroup(row.lender, row.picked, row.settled, todayYmd))
    .sort(
      (a, b) =>
        Number(b.overdueAmount > 0) - Number(a.overdueAmount > 0) ||
        b.remaining - a.remaining ||
        a.name.localeCompare(b.name, 'es'),
    );
};

export type LoansTotals = {
  remaining: number;
  total: number;
  pct: number;
  overdueAmount: number;
  endYmd: string | null;
};

export const summarizeGroups = (groups: readonly LenderGroup[]): LoansTotals => {
  const remaining = sum(groups, (group) => group.remaining);
  const total = sum(groups, (group) => group.total);
  return {
    remaining,
    total,
    pct: progressPct(total - remaining, total),
    overdueAmount: sum(groups, (group) => group.overdueAmount),
    endYmd: groups.reduce<string | null>(
      (latest, { endYmd }) => (endYmd && (!latest || endYmd > latest) ? endYmd : latest),
      null,
    ),
  };
};

export type SettledLender = {
  key: string;
  lenderId: number | null;
  name: string;
  providerIconKey: string | null;
  loanCount: number;
  lastPaidYmd: string | null;
};

/** Lenders with paid-off loans and nothing active or paused. */
export const listSettledLenders = (
  lenders: readonly LenderListItem[],
  loans: readonly LoanListItem[],
  todayYmd: string,
): SettledLender[] => {
  const open = new Set(
    loans
      .filter((loan) => loan.status === 'ACTIVE' || loan.status === 'PAUSED')
      .map((loan) => lenderKey(loan.lenderId)),
  );
  return groupLoansByLender(lenders, loans, 'PAID_OFF', todayYmd)
    .filter((group) => !open.has(group.key))
    .map((group) => ({
      key: group.key,
      lenderId: group.lenderId,
      name: group.name,
      providerIconKey: group.providerIconKey,
      loanCount: group.loans.length,
      lastPaidYmd: group.loans
        .flatMap((loan) => loan.payments ?? [])
        .reduce<string | null>(
          (latest, { paidAt }) => (paidAt && (!latest || paidAt > latest) ? paidAt : latest),
          null,
        ),
    }))
    .sort((a, b) => (b.lastPaidYmd ?? '').localeCompare(a.lastPaidYmd ?? ''));
};

export type UpcomingItem = {
  key: string;
  lenderKey: string;
  lenderId: number | null;
  name: string;
  providerIconKey: string | null;
  /** The first one when several late days are joined. */
  date: string;
  severalDates: boolean;
  amount: number;
  count: number;
  payroll: boolean;
  /** Part of what "Pagar" covers today for this lender. */
  payable: boolean;
};

export type UpcomingGroup = {
  key: string;
  kind: 'overdue' | 'current' | 'later';
  startYmd: string;
  endYmd: string;
  total: number;
  items: UpcomingItem[];
};

const fortnightOf = (ymd: string) => {
  const ref = getCalendarFortnightRefForYmd(ymd);
  return getFortnightYmdBounds(ref.year, ref.month, ref.period);
};

/** Next payments, one row per lender and day (per lender when late): Vencido, Esta quincena, then each quincena. */
export const groupUpcomingPayments = (
  groups: readonly LenderGroup[],
  todayYmd: string,
): UpcomingGroup[] => {
  const current = fortnightOf(todayYmd).startYmd;
  const result = new Map<string, UpcomingGroup>();
  for (const group of groups) {
    const payableIds = new Set(
      (group.lender?.payWindow.included ?? []).map((row) => row.id),
    );
    const items = new Map<string, UpcomingItem>();
    for (const loan of group.loans) {
      if (loan.status !== 'ACTIVE') continue;
      const payroll = isPayrollLoan(loan);
      for (const row of getScheduledPayments(loan)) {
        const day = row.dueDate < todayYmd ? 'vencido' : row.dueDate;
        const key = `${group.key}:${day}:${payroll ? 'nomina' : 'billetera'}`;
        const item = items.get(key) ?? {
          key,
          lenderKey: group.key,
          lenderId: group.lenderId,
          name: group.name,
          providerIconKey: group.providerIconKey,
          date: row.dueDate,
          severalDates: false,
          amount: 0,
          count: 0,
          payroll,
          payable: false,
        };
        item.severalDates = item.severalDates || row.dueDate !== item.date;
        if (row.dueDate < item.date) item.date = row.dueDate;
        item.amount = roundMoney(item.amount + row.amount);
        item.count += 1;
        item.payable = item.payable || payableIds.has(row.id);
        items.set(key, item);
      }
    }
    for (const item of items.values()) {
      const overdue = item.date < todayYmd;
      const bounds = fortnightOf(item.date);
      const key = overdue ? 'overdue' : bounds.startYmd;
      const target = result.get(key) ?? {
        key,
        kind: overdue ? 'overdue' : bounds.startYmd === current ? 'current' : 'later',
        ...bounds,
        total: 0,
        items: [],
      };
      target.total = roundMoney(target.total + item.amount);
      target.items.push(item);
      result.set(key, target);
    }
  }
  return [...result.values()]
    .map((group) => ({
      ...group,
      items: group.items.sort(
        (a, b) => a.date.localeCompare(b.date) || b.amount - a.amount,
      ),
    }))
    .sort((a, b) =>
      a.kind === 'overdue' ? -1 : b.kind === 'overdue' ? 1 : a.startYmd.localeCompare(b.startYmd),
    );
};

export type FortnightDue = { amount: number; count: number; overdueCount: number };

/** What has to be paid by the end of this quincena, late payments included. */
export const summarizeFortnightDue = (
  upcoming: readonly UpcomingGroup[],
): FortnightDue => {
  const due = upcoming.filter((group) => group.kind !== 'later');
  return {
    amount: sum(due, (group) => group.total),
    count: due.reduce((count, group) => count + group.items.length, 0),
    overdueCount: due.find((group) => group.kind === 'overdue')?.items.length ?? 0,
  };
};

export type LoanMonth = {
  /** YYYY-MM */
  month: string;
  amount: number;
  /** Amount per lender key. */
  byLender: Record<string, number>;
};

const nextMonth = (month: string): string => {
  const [year, value] = month.split('-').map(Number) as [number, number];
  return value === 12 ? `${year + 1}-01` : `${year}-${String(value + 1).padStart(2, '0')}`;
};

/** Planned payments per month. Late ones count in the current month. */
export const buildLoanMonths = (
  groups: readonly LenderGroup[],
  todayYmd: string,
): LoanMonth[] => {
  const months = new Map<string, LoanMonth>();
  for (const group of groups) {
    for (const loan of group.loans) {
      if (loan.status !== 'ACTIVE') continue;
      for (const row of getScheduledPayments(loan)) {
        const month = (row.dueDate < todayYmd ? todayYmd : row.dueDate).slice(0, 7);
        const entry = months.get(month) ?? { month, amount: 0, byLender: {} };
        entry.amount = roundMoney(entry.amount + row.amount);
        entry.byLender[group.key] = roundMoney(
          (entry.byLender[group.key] ?? 0) + row.amount,
        );
        months.set(month, entry);
      }
    }
  }
  const keys = [...months.keys()].sort();
  const last = keys.at(-1);
  const result: LoanMonth[] = [];
  for (let month = keys[0]; month && last && month <= last; month = nextMonth(month)) {
    result.push(months.get(month) ?? { month, amount: 0, byLender: {} });
  }
  return result;
};

/** A drop smaller than this share of the month before is not worth a flag. */
const MIN_DROP_SHARE = 0.05;

/**
 * Index of the month where the payment falls the most. The first step is
 * ignored: late payments make the current month look bigger than it is.
 */
export const findBiggestDrop = (months: readonly LoanMonth[]): number | null => {
  let best: { index: number; drop: number } | null = null;
  for (let index = 2; index < months.length; index += 1) {
    const before = months[index - 1]!.amount;
    const now = months[index]!.amount;
    const drop = before - now;
    if (now <= 0 || drop < before * MIN_DROP_SHARE) continue;
    if (!best || drop > best.drop) best = { index, drop };
  }
  return best?.index ?? null;
};

/**
 * Which month names fit under the bars: the selected one, each January and the
 * drop go first, then every third, never closer than a name needs.
 */
export const pickMonthLabels = (
  months: readonly LoanMonth[],
  options: { selected: number; drop: number | null; columnWidth: number; labelWidth?: number },
): Set<number> => {
  const { selected, drop, columnWidth, labelWidth = 26 } = options;
  const gap = Math.max(1, Math.ceil(labelWidth / Math.max(columnWidth, 1)));
  const every = gap === 1 ? 1 : Math.max(3, gap);
  const januaries = months.flatMap((row, index) =>
    index > 0 && row.month.endsWith('-01') ? [index] : [],
  );
  const picked = new Set<number>();
  const candidates = [
    selected,
    ...januaries,
    ...(drop == null ? [] : [drop]),
    ...months.flatMap((_, index) => (index % every === 0 ? [index] : [])),
  ];
  for (const index of candidates) {
    if (index < 0 || index >= months.length) continue;
    if ([...picked].every((other) => other === index || Math.abs(other - index) >= gap)) {
      picked.add(index);
    }
  }
  return picked;
};

export type MonthPayRow = {
  group: LenderGroup;
  installments: { id: number; amount: number; walletId: number | null }[];
  amount: number;
  hasOverdue: boolean;
};

/** Wallet installments due up to the end of this month, per lender. */
export const listMonthPayments = (
  groups: readonly LenderGroup[],
  todayYmd: string,
): MonthPayRow[] => {
  const month = todayYmd.slice(0, 7);
  return groups.flatMap((group) => {
    const rows = group.loans
      .filter((loan) => loan.status === 'ACTIVE' && !isPayrollLoan(loan))
      .flatMap((loan) =>
        getScheduledPayments(loan)
          .filter((row) => row.dueDate.slice(0, 7) <= month)
          .map((row) => ({ row, walletId: row.sourceWalletId ?? loan.sourceWalletId })),
      );
    if (rows.length === 0) return [];
    return [
      {
        group,
        installments: rows.map(({ row, walletId }) => ({
          id: row.id,
          amount: row.amount,
          walletId,
        })),
        amount: sum(rows, ({ row }) => row.amount),
        hasOverdue: rows.some(({ row }) => row.dueDate < todayYmd),
      },
    ];
  });
};

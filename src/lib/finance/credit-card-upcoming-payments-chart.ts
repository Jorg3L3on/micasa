import { formatChartAxisMonth } from '@/lib/calendar-dates';
import { cardStatementForCharge } from '@/lib/finance/card-statement-cycle';
import { roundMoney } from '@/lib/finance/credit-card-msi-period-due';

/** Today's statement once something was paid. With 0 left, its cuotas and the older ones are paid. */
export type PaidCardStatement = {
  statement_end: string;
  /** Cutoff that follows it: a cuota dated up to this day belongs to the statement. */
  cycle_end: string;
  /** What it still asks for. */
  remaining: number;
};

export type UpcomingPaymentsChartInput = {
  paymentHistory: Array<{ paid_at: string; amount: number }>;
  installmentActivePurchases: Array<{
    id?: number;
    description?: string;
    amount: number;
    /** Day the cuota was charged: it tells which statement bills it. */
    payment_date: string;
    credit_installment_current: number | null;
    credit_installment_total: number | null;
    fortnight_year?: number;
    fortnight_month?: number;
    fortnight_period?: 'FIRST' | 'SECOND';
  }>;
  cutoffDay: number;
  dueDay: number;
  paidStatement?: PaidCardStatement | null;
  scheduledPayments: Array<{
    id?: number;
    dueDate: string;
    amount: number;
    label?: string | null;
    status: 'SCHEDULED' | 'PAID';
  }>;
  installmentPlans: Array<{
    id?: number;
    name?: string;
    payments: Array<{
      id?: number;
      dueDate: string;
      amount: number;
      status: 'SCHEDULED' | 'PAID';
    }>;
  }>;
  /** YYYY-MM in America/Mexico_City — first month on the axis. */
  fromMonthKey: string;
};

export type UpcomingPaymentsChartPoint = {
  monthKey: string;
  label: string;
  paid: number;
  pending: number;
  msi: number;
  plans: number;
  scheduled: number;
};

export type UpcomingPaymentSourceKind = 'scheduled' | 'msi' | 'plan';

export type UpcomingPaymentSourceRow = {
  id: string;
  kind: UpcomingPaymentSourceKind;
  monthKey: string;
  amount: number;
  title: string;
  subtitle: string;
  dueDate?: string;
  scheduledPaymentId?: number;
  /** Registered purchase of an MSI cuota. */
  purchaseId?: number;
  fortnightHref?: string;
};

export const monthKeyFromYmd = (ymd: string) => ymd.slice(0, 7);

export const addMonthsToMonthKey = (key: string, delta: number): string => {
  const [year, month] = key.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1 + delta, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
};

export const labelFromMonthKey = (key: string): string => formatChartAxisMonth(key);

const monthKeysInclusive = (from: string, to: string): string[] => {
  if (to < from) return [from];
  const keys: string[] = [];
  let cursor = from;
  while (cursor <= to && keys.length < 60) {
    keys.push(cursor);
    cursor = addMonthsToMonthKey(cursor, 1);
  }
  return keys;
};

type Bucket = {
  paid: number;
  msi: number;
  plans: number;
  scheduled: number;
};

const emptyBucket = (): Bucket => ({
  paid: 0,
  msi: 0,
  plans: 0,
  scheduled: 0,
});

/**
 * Forward-looking month series: current month through the last month with
 * something still to pay (MSI remaining, plan cuotas, scheduled payments).
 * Historical paid months before `fromMonthKey` are omitted.
 */
export const buildUpcomingCreditCardPaymentsChart = (
  input: UpcomingPaymentsChartInput,
): UpcomingPaymentsChartPoint[] => {
  const buckets = new Map<string, Bucket>();
  const ensure = (key: string) => {
    if (!buckets.has(key)) buckets.set(key, emptyBucket());
    return buckets.get(key)!;
  };

  for (const payment of input.paymentHistory) {
    const key = monthKeyFromYmd(payment.paid_at);
    if (key < input.fromMonthKey) continue;
    ensure(key).paid += Number(payment.amount) || 0;
  }

  for (const row of buildUpcomingCreditCardPaymentSources(input)) {
    const bucket = ensure(row.monthKey);
    if (row.kind === 'msi') bucket.msi += row.amount;
    else if (row.kind === 'plan') bucket.plans += row.amount;
    else bucket.scheduled += row.amount;
  }

  let lastPendingKey = input.fromMonthKey;
  for (const [key, bucket] of buckets.entries()) {
    const pending = bucket.msi + bucket.plans + bucket.scheduled;
    if (pending > 0 && key > lastPendingKey) lastPendingKey = key;
  }

  const hasAnyPending = Array.from(buckets.values()).some(
    (bucket) => bucket.msi + bucket.plans + bucket.scheduled > 0,
  );
  const hasPaidInWindow = Array.from(buckets.entries()).some(
    ([key, bucket]) => key >= input.fromMonthKey && bucket.paid > 0,
  );

  if (!hasAnyPending && !hasPaidInWindow) {
    return [];
  }

  const endKey = hasAnyPending ? lastPendingKey : input.fromMonthKey;

  return monthKeysInclusive(input.fromMonthKey, endKey).map((key) => {
    const bucket = buckets.get(key) ?? emptyBucket();
    const pending = bucket.msi + bucket.plans + bucket.scheduled;
    return {
      monthKey: key,
      label: labelFromMonthKey(key),
      paid: bucket.paid,
      pending,
      msi: bucket.msi,
      plans: bucket.plans,
      scheduled: bucket.scheduled,
    };
  });
};

const monthsBetween = (from: string, to: string): number => {
  const [fromYear, fromMonth] = from.split('-').map(Number);
  const [toYear, toMonth] = to.split('-').map(Number);
  return (toYear - fromYear) * 12 + (toMonth - fromMonth);
};

/**
 * Line items that explain each yellow bar: scheduled payments, MSI cuotas,
 * and remaining plan installments from `fromMonthKey` onward. Each sits in the
 * month its statement is paid, and leaves the list once that statement is paid.
 */
export const buildUpcomingCreditCardPaymentSources = (
  input: UpcomingPaymentsChartInput,
  ownerQueryString = '',
): UpcomingPaymentSourceRow[] => {
  const rows: UpcomingPaymentSourceRow[] = [];
  const paid = input.paidStatement;
  const settled = paid?.remaining === 0 ? paid : null;
  /** Cuotas of a statement paid in part, with the day each one is due. */
  const partlyPaid: Array<{ row: UpcomingPaymentSourceRow; dueDate: string }> = [];
  const add = (row: UpcomingPaymentSourceRow, dueDate: string, ofPaidStatement: boolean) => {
    rows.push(row);
    if (ofPaidStatement) partlyPaid.push({ row, dueDate });
  };
  const isPaidStatementDate = (dueDate: string) =>
    paid != null && dueDate > paid.statement_end && dueDate <= paid.cycle_end;
  const isSettledDate = (dueDate: string) => settled != null && dueDate <= settled.cycle_end;

  for (const payment of input.scheduledPayments) {
    if (payment.status !== 'SCHEDULED') continue;
    const monthKey = monthKeyFromYmd(payment.dueDate);
    if (isSettledDate(payment.dueDate)) continue;
    add({
      id: `scheduled-${payment.id ?? payment.dueDate}-${payment.amount}`,
      kind: 'scheduled',
      monthKey,
      amount: Number(payment.amount) || 0,
      title: payment.label?.trim() || 'Pago programado',
      subtitle: 'Programado',
      dueDate: payment.dueDate,
      scheduledPaymentId: payment.id,
    }, payment.dueDate, isPaidStatementDate(payment.dueDate));
  }

  for (const purchase of input.installmentActivePurchases) {
    if (
      purchase.credit_installment_current == null ||
      purchase.credit_installment_total == null
    ) {
      continue;
    }
    const remaining =
      purchase.credit_installment_total - purchase.credit_installment_current;
    const fortnightHref =
      purchase.fortnight_year != null &&
      purchase.fortnight_month != null &&
      purchase.fortnight_period
        ? `/fortnight/${purchase.fortnight_year}/${String(purchase.fortnight_month).padStart(2, '0')}/${purchase.fortnight_period}${ownerQueryString}`
        : undefined;
    const billed = cardStatementForCharge(purchase.payment_date, input.cutoffDay, input.dueDay);
    const paidCuotas = paid ? monthsBetween(billed.statementEnd, paid.statement_end) : 0;
    for (let i = 1; i <= remaining; i += 1) {
      const monthKey = addMonthsToMonthKey(monthKeyFromYmd(billed.dueDate), i);
      if (settled && i <= paidCuotas) continue;
      const installmentNumber = purchase.credit_installment_current + i;
      add({
        id: `msi-${purchase.id ?? purchase.description}-${monthKey}`,
        kind: 'msi',
        monthKey,
        amount: Number(purchase.amount) || 0,
        title: purchase.description?.trim() || 'Compra a meses',
        subtitle: `MSI · cuota ${installmentNumber} de ${purchase.credit_installment_total}`,
        purchaseId: purchase.id,
        fortnightHref,
      }, `${monthKey}${billed.dueDate.slice(7)}`, paid != null && i === paidCuotas);
    }
  }

  for (const plan of input.installmentPlans) {
    for (const payment of plan.payments) {
      if (payment.status !== 'SCHEDULED') continue;
      const monthKey = monthKeyFromYmd(payment.dueDate);
      if (isSettledDate(payment.dueDate)) continue;
      add({
        id: `plan-${plan.id ?? plan.name}-${payment.id ?? payment.dueDate}`,
        kind: 'plan',
        monthKey,
        amount: Number(payment.amount) || 0,
        title: plan.name?.trim() || 'Plan a meses',
        subtitle: 'Plan a meses',
        dueDate: payment.dueDate,
      }, payment.dueDate, isPaidStatementDate(payment.dueDate));
    }
  }

  // What the statement still asks for is the most its cuotas can add up to. The
  // payment covers the earliest ones first.
  let covered = partlyPaid.reduce((sum, { row }) => sum + row.amount, 0) - (paid?.remaining ?? 0);
  for (const { row } of partlyPaid.sort((a, b) => a.dueDate.localeCompare(b.dueDate))) {
    if (covered <= 0) break;
    const part = Math.min(row.amount, covered);
    row.amount = roundMoney(row.amount - part);
    covered = roundMoney(covered - part);
  }

  const listed = rows.filter((row) => row.monthKey >= input.fromMonthKey && row.amount > 0);
  return listed.sort((a, b) => {
    const month = a.monthKey.localeCompare(b.monthKey);
    if (month !== 0) return month;
    return a.title.localeCompare(b.title, 'es');
  });
};

/** What the purchases a meses still have to charge: the same cuotas the chart lists. */
export const sumUpcomingMsi = (input: Omit<UpcomingPaymentsChartInput, 'paymentHistory'>): number =>
  roundMoney(
    buildUpcomingCreditCardPaymentSources({ ...input, paymentHistory: [] })
      .filter((row) => row.kind === 'msi')
      .reduce((sum, row) => sum + row.amount, 0),
  );

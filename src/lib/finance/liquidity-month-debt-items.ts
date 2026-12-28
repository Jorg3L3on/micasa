export type MonthDebtItemKind = 'card' | 'msi' | 'loan';

/** One loan contract inside a lender row, as of a given month. */
export type MonthDebtContract = {
  loan_id: number;
  name: string;
  is_payroll: boolean;
  /** Balance still owed from this month on (this month's payment included). */
  remaining: number;
  /** Due in this month. */
  payment_amount: number;
  /** Scheduled payments left from this month on. */
  remaining_payments: number;
  /** Earliest due date in this month, or the next one after it. */
  next_due_date?: string;
};

export type MonthDebtItem = {
  id: string;
  kind: MonthDebtItemKind;
  title: string;
  subtitle: string;
  /** Remaining balance owed as of this month (projection), or paid amount (past). */
  amount: number;
  /** Payment due this month for cash-flow chart/metrics. */
  payment_amount?: number;
  /** Civil due date when the schedule knows a day. Never inferred. */
  due_date?: string;
  /** Prestamista shown as the row icon (loans only). */
  lender_name?: string;
  lender_icon_key?: string | null;
  /** Wallet provider icon (cards and compras a meses). */
  wallet_icon_key?: string | null;
  /** Loans only: the contracts behind a lender row. */
  contracts?: MonthDebtContract[];
};

type ObligationLike = {
  source: string;
  next_due_payment: number;
  /** Cuotas inside `next_due_payment` that have their own track. */
  tracked_cuotas_due?: number;
  wallet_id: number;
  wallet_name: string;
  loan_id?: number;
  loan_payment_id?: number;
  loan_name?: string;
  lender?: string;
};

type MilestoneLike = {
  due_date: string;
  obligations: ObligationLike[];
};

type TrackScheduleEntry = {
  month_key: string;
  amount: number;
  due_date?: string;
};

type DebtTrackLike = {
  id: string;
  kind: string;
  title: string;
  subtitle: string;
  start_month_key: string;
  end_month_key: string;
  monthly_amount: number;
  schedule?: TrackScheduleEntry[];
  wallet_id?: number;
  wallet_name?: string;
  lender_name?: string;
  lender_icon_key?: string | null;
  contracts?: Array<{
    loan_id: number;
    name: string;
    is_payroll: boolean;
    schedule: Array<{ month_key: string; amount: number; due_date: string }>;
  }>;
};

/** @deprecated Payroll rows are folded into loan tracks with schedules. */
export type PayrollDebtLineItem = {
  month_key: string;
  loan_id: number;
  title: string;
  subtitle: string;
  amount: number;
};

const monthKeyFromYmd = (ymd: string): string => ymd.slice(0, 7);

const roundMoney = (value: number): number => Math.round(value * 100) / 100;

const remainingBalanceFromSchedule = (
  schedule: readonly TrackScheduleEntry[],
  monthKey: string,
): number =>
  roundMoney(
    schedule
      .filter((entry) => entry.month_key >= monthKey)
      .reduce((sum, entry) => sum + entry.amount, 0),
  );

const paymentDueInMonth = (
  schedule: readonly TrackScheduleEntry[],
  monthKey: string,
): number =>
  roundMoney(
    schedule
      .filter((entry) => entry.month_key === monthKey)
      .reduce((sum, entry) => sum + entry.amount, 0),
  );

/** Contract figures for one month; drops contracts already paid off by then. */
export const contractsForMonth = (
  contracts: NonNullable<DebtTrackLike['contracts']>,
  monthKey: string,
): MonthDebtContract[] =>
  contracts
    .map((contract) => {
      const ahead = contract.schedule.filter((entry) => entry.month_key >= monthKey);
      const next = ahead[0];
      return {
        loan_id: contract.loan_id,
        name: contract.name,
        is_payroll: contract.is_payroll,
        remaining: roundMoney(ahead.reduce((sum, entry) => sum + entry.amount, 0)),
        payment_amount: paymentDueInMonth(contract.schedule, monthKey),
        remaining_payments: ahead.length,
        ...(next ? { next_due_date: next.due_date } : {}),
      };
    })
    .filter((contract) => contract.remaining > 0)
    .sort((a, b) => b.remaining - a.remaining || a.name.localeCompare(b.name, 'es'));

export const scheduleForTrack = (track: DebtTrackLike): TrackScheduleEntry[] => {
  if (track.schedule && track.schedule.length > 0) {
    return track.schedule;
  }
  // Fallback for tracks without an explicit schedule (monthly annuity).
  const entries: TrackScheduleEntry[] = [];
  let [year, month] = track.start_month_key.split('-').map(Number);
  const end = track.end_month_key;
  while (true) {
    const key = `${year}-${String(month).padStart(2, '0')}`;
    if (key > end) break;
    entries.push({ month_key: key, amount: track.monthly_amount });
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }
  return entries;
};

/**
 * Builds per-month debt concepts.
 * `amount` is remaining balance as of that month (declines after each cuota).
 * `payment_amount` is what is due that month (for cash-flow chart/metrics).
 */
export const buildMonthDebtItems = (
  monthKeys: string[],
  milestones: MilestoneLike[],
  debtTracks: DebtTrackLike[],
  _payrollItems: PayrollDebtLineItem[] = [],
  walletIconKeys: ReadonlyMap<number, string | null> = new Map(),
): Map<string, MonthDebtItem[]> => {
  const walletIconKeyFor = (walletId: number | undefined): string | null =>
    walletId == null ? null : (walletIconKeys.get(walletId) ?? null);

  const map = new Map<string, MonthDebtItem[]>();
  for (const key of monthKeys) {
    map.set(key, []);
  }

  const push = (key: string, item: MonthDebtItem) => {
    const list = map.get(key);
    if (!list || item.amount <= 0) return;
    list.push(item);
  };

  // Revolving card statement dues (current cycle estimate / ledger).
  for (const milestone of milestones) {
    const key = monthKeyFromYmd(milestone.due_date);
    for (const obligation of milestone.obligations) {
      if (obligation.source !== 'credit_card_statement') continue;
      const amount = obligation.next_due_payment - (obligation.tracked_cuotas_due ?? 0);
      push(key, {
        id: `card-${obligation.wallet_id}-${milestone.due_date}`,
        kind: 'card',
        title: obligation.wallet_name,
        subtitle: 'Adeudo de tarjeta',
        amount,
        payment_amount: amount,
        wallet_icon_key: walletIconKeyFor(obligation.wallet_id),
      });
    }
  }

  for (const track of debtTracks) {
    if (track.kind !== 'loan' && track.kind !== 'msi' && track.kind !== 'installment_plan') {
      continue;
    }
    const schedule = scheduleForTrack(track);
    if (schedule.length === 0) continue;

    const firstMonth = schedule[0]!.month_key;
    const lastMonth = schedule[schedule.length - 1]!.month_key;

    for (const key of monthKeys) {
      if (key < firstMonth || key > lastMonth) continue;
      // Only show while the track is still active in the visible horizon window.
      if (key < track.start_month_key || key > track.end_month_key) continue;

      const remaining = remainingBalanceFromSchedule(schedule, key);
      if (remaining <= 0) continue;

      const payment = paymentDueInMonth(schedule, key);
      const dueDate = schedule
        .filter((entry) => entry.month_key === key && entry.due_date)
        .map((entry) => entry.due_date as string)
        .sort()[0];
      const kind: MonthDebtItemKind =
        track.kind === 'loan' ? 'loan' : 'msi';
      push(key, {
        id: `${track.id}-${key}`,
        kind,
        title: track.title,
        subtitle:
          kind === 'msi'
            ? (track.wallet_name ?? track.subtitle)
            : track.subtitle,
        amount: remaining,
        payment_amount: payment,
        ...(dueDate ? { due_date: dueDate } : {}),
        ...(kind === 'loan'
          ? track.lender_name
            ? { lender_name: track.lender_name, lender_icon_key: track.lender_icon_key ?? null }
            : {}
          : { wallet_icon_key: walletIconKeyFor(track.wallet_id) }),
        ...(kind === 'loan' && track.contracts && track.contracts.length > 0
          ? { contracts: contractsForMonth(track.contracts, key) }
          : {}),
      });
    }
  }

  for (const list of map.values()) {
    sortMonthDebtItems(list);
  }

  return map;
};

export type MonthDebtItemInput = {
  month_key: string;
  kind: MonthDebtItemKind;
  group_id: string;
  title: string;
  subtitle: string;
  amount: number;
  lender_name?: string;
  lender_icon_key?: string | null;
  wallet_icon_key?: string | null;
};

const sortMonthDebtItems = (list: MonthDebtItem[]): void => {
  list.sort((a, b) => {
    const amountDiff = b.amount - a.amount;
    if (amountDiff !== 0) return amountDiff;
    return a.title.localeCompare(b.title, 'es');
  });
};

/** Merge same-concept rows (one wallet / one loan) into a month list. */
export const groupDebtItemsByMonth = (
  inputs: readonly MonthDebtItemInput[],
): Map<string, MonthDebtItem[]> => {
  const merged = new Map<string, { month_key: string; item: MonthDebtItem }>();
  for (const input of inputs) {
    if (input.amount <= 0) continue;
    const mergeKey = `${input.month_key}::${input.kind}::${input.group_id}`;
    const previous = merged.get(mergeKey);
    if (previous) {
      previous.item.amount = roundMoney(previous.item.amount + input.amount);
      continue;
    }
    merged.set(mergeKey, {
      month_key: input.month_key,
      item: {
        id: `${input.kind}-${input.group_id}-${input.month_key}`,
        kind: input.kind,
        title: input.title,
        subtitle: input.subtitle,
        amount: roundMoney(input.amount),
        ...(input.lender_name
          ? { lender_name: input.lender_name, lender_icon_key: input.lender_icon_key ?? null }
          : {}),
        ...(input.kind === 'loan' ? {} : { wallet_icon_key: input.wallet_icon_key ?? null }),
      },
    });
  }

  const map = new Map<string, MonthDebtItem[]>();
  for (const { month_key, item } of merged.values()) {
    const list = map.get(month_key) ?? [];
    list.push(item);
    map.set(month_key, list);
  }
  for (const list of map.values()) {
    sortMonthDebtItems(list);
  }
  return map;
};

export const pastLoanDebtSubtitle = (paymentSource: string, lender: string): string =>
  paymentSource === 'PAYROLL_DEDUCTION' ? `Nómina · ${lender}` : lender;

/** Sum of remaining balances (projection table total). */
export const monthDebtItemsTotal = (items: readonly MonthDebtItem[]): number =>
  items.reduce((sum, item) => sum + item.amount, 0);

/** Sum of payments due this month (chart / “Pagos del mes”). */
export const monthDebtPaymentsTotal = (items: readonly MonthDebtItem[]): number =>
  items.reduce((sum, item) => sum + (item.payment_amount ?? 0), 0);

import type {
  LiquidityMonthlySeriesItem,
  LiquidityProjectionEvent,
  LiquidityProjectionSummary,
} from '@/types/catalog';
import type {
  LiquidityProjectionResult,
  LiquidityProjectionTrack,
} from '@/lib/finance/liquidity-projection.service';
import { shiftMonthKey } from '@/lib/finance/liquidity-chart-range';
import {
  buildMonthDebtItems,
  monthDebtPaymentsTotal,
  scheduleForTrack,
  type MonthDebtItem,
} from '@/lib/finance/liquidity-month-debt-items';

/**
 * Slim answer for the Análisis screen (`?view=panel`). A debt repeats in every
 * month it is alive, so instead of one list per month this carries each debt
 * once with its payment calendar, and the browser builds the month it shows
 * with `buildMonthDebtItems`, the same function the full projection uses.
 */

/**
 * `count` consecutive months from `month_key` paying `amount`. `due` is the day
 * of the month ("08"), or a full date when it falls outside its month.
 */
type PaymentRun = [month_key: string, count: number, amount: number, due: string | null];

type PanelDebtTrack = {
  id: string;
  kind: 'loan' | 'msi';
  title: string;
  subtitle: string;
  start_month_key: string;
  end_month_key: string;
  payments: PaymentRun[];
  wallet_id?: number;
  lender_name?: string;
  lender_icon_key?: string | null;
  contracts?: Array<{
    loan_id: number;
    name: string;
    is_payroll: boolean;
    payments: PaymentRun[];
  }>;
};

export type LiquidityPanelMonth = Pick<
  LiquidityMonthlySeriesItem,
  'month_key' | 'outstanding_debt_total'
> & {
  /** Sum of the debt payments due this month. */
  payments_total: number;
};

export type LiquidityPanelEvent = Pick<
  LiquidityProjectionEvent,
  | 'event_type'
  | 'event_date'
  | 'month_key'
  | 'title'
  | 'subtitle'
  | 'loan_id'
  | 'expense_id'
  | 'installment_plan_id'
>;

export type LiquidityPanelResponse = {
  as_of: string;
  summary: Pick<LiquidityProjectionSummary, 'funding_total'>;
  monthly_series: LiquidityPanelMonth[];
  projection_events: LiquidityPanelEvent[];
  /** Input of `liquidityPanelDebtItems`; read a month's debts through it. */
  debt_source: {
    card_dues: Array<{
      due_date: string;
      wallet_id: number;
      wallet_name: string;
      amount: number;
    }>;
    tracks: PanelDebtTrack[];
    wallet_icon_keys: Array<[wallet_id: number, icon_key: string | null]>;
    /** Past and current months: recorded balances, not derived from the calendars. */
    listed_months: Record<string, MonthDebtItem[]>;
  };
};

type ScheduleEntry = { month_key: string; amount: number; due_date?: string };

const toPaymentRuns = (schedule: readonly ScheduleEntry[]): PaymentRun[] => {
  const runs: PaymentRun[] = [];
  for (const { month_key, amount, due_date } of schedule) {
    const due = due_date?.startsWith(`${month_key}-`)
      ? due_date.slice(month_key.length + 1)
      : (due_date ?? null);
    const last = runs.at(-1);
    if (
      last &&
      last[2] === amount &&
      last[3] === due &&
      shiftMonthKey(last[0], last[1]) === month_key
    ) {
      last[1] += 1;
    } else {
      runs.push([month_key, 1, amount, due]);
    }
  }
  return runs;
};

const fromPaymentRuns = (runs: readonly PaymentRun[]): ScheduleEntry[] =>
  runs.flatMap(([from, count, amount, due]) =>
    Array.from({ length: count }, (_, index) => {
      const month_key = shiftMonthKey(from, index);
      return {
        month_key,
        amount,
        ...(due ? { due_date: due.length === 2 ? `${month_key}-${due}` : due } : {}),
      };
    }),
  );

const toPanelTrack = (track: LiquidityProjectionTrack): PanelDebtTrack => {
  const isLoan = track.kind === 'loan';
  return {
    id: track.id,
    kind: isLoan ? 'loan' : 'msi',
    title: track.title,
    subtitle: isLoan ? track.subtitle : (track.wallet_name ?? track.subtitle),
    start_month_key: track.start_month_key,
    end_month_key: track.end_month_key,
    payments: toPaymentRuns(scheduleForTrack(track)),
    ...(isLoan
      ? { lender_name: track.lender_name, lender_icon_key: track.lender_icon_key }
      : { wallet_id: track.wallet_id }),
    contracts: track.contracts?.map(({ loan_id, name, is_payroll, schedule }) => ({
      loan_id,
      name,
      is_payroll,
      payments: toPaymentRuns(schedule),
    })),
  };
};

/** Debts of one month, exactly as the full projection lists them. */
export const liquidityPanelDebtItems = (
  { debt_source: source }: LiquidityPanelResponse,
  monthKey: string,
): MonthDebtItem[] => {
  const listed = source.listed_months[monthKey];
  if (listed) return listed;

  const built = buildMonthDebtItems(
    [monthKey],
    source.card_dues.map((due) => ({
      due_date: due.due_date,
      obligations: [
        {
          source: 'credit_card_statement',
          next_due_payment: due.amount,
          wallet_id: due.wallet_id,
          wallet_name: due.wallet_name,
        },
      ],
    })),
    source.tracks.map(({ payments, contracts, ...track }) => ({
      ...track,
      monthly_amount: 0,
      schedule: fromPaymentRuns(payments),
      contracts: contracts?.map(({ payments: contractPayments, ...contract }) => ({
        ...contract,
        schedule: fromPaymentRuns(contractPayments).map((entry) => ({
          ...entry,
          due_date: entry.due_date ?? '',
        })),
      })),
    })),
    [],
    new Map(source.wallet_icon_keys),
  );
  return built.get(monthKey) ?? [];
};

export const toLiquidityPanel = (
  projection: LiquidityProjectionResult,
  walletIconKeys: ReadonlyMap<number, string | null>,
  /** Months whose debts come from recorded balances instead of the calendars. */
  recordedMonthKeys: ReadonlySet<string>,
): LiquidityPanelResponse => {
  const listedMonths = projection.monthly_series.filter((month) =>
    recordedMonthKeys.has(month.month_key),
  );
  const builtMonthKeys = projection.monthly_series
    .map((month) => month.month_key)
    .filter((monthKey) => !recordedMonthKeys.has(monthKey));

  return {
    as_of: projection.as_of,
    summary: { funding_total: projection.summary.funding_total },
    monthly_series: projection.monthly_series.map((month) => ({
      month_key: month.month_key,
      outstanding_debt_total: month.outstanding_debt_total,
      payments_total: monthDebtPaymentsTotal(month.debt_items),
    })),
    projection_events: projection.projection_events.map((event) => ({
      event_type: event.event_type,
      event_date: event.event_date,
      month_key: event.month_key,
      title: event.title,
      subtitle: event.subtitle,
      loan_id: event.loan_id,
      expense_id: event.expense_id,
      installment_plan_id: event.installment_plan_id,
    })),
    debt_source: {
      listed_months: Object.fromEntries(
        listedMonths.map((month) => [month.month_key, month.debt_items]),
      ),
      card_dues: projection.milestones
        .filter((milestone) => builtMonthKeys.includes(milestone.due_date.slice(0, 7)))
        .flatMap((milestone) =>
          milestone.obligations
            .filter((obligation) => obligation.source === 'credit_card_statement')
            .map((obligation) => ({
              due_date: milestone.due_date,
              wallet_id: obligation.wallet_id,
              wallet_name: obligation.wallet_name,
              amount: obligation.next_due_payment - (obligation.tracked_cuotas_due ?? 0),
            })),
        ),
      tracks: projection.projection_tracks
        .filter((track) =>
          builtMonthKeys.some(
            (monthKey) => monthKey >= track.start_month_key && monthKey <= track.end_month_key,
          ),
        )
        .map(toPanelTrack),
      wallet_icon_keys: [...walletIconKeys],
    },
  };
};

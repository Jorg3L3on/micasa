import type {
  CardObligationAmountSource,
  PlannerCardPaymentStatusUi,
} from '@/lib/finance/card-statement-obligation';
import { formatCurrency } from '@/lib/utils';

export const BANK_CHARGES_ESTIMATE_KEY = 'bank_charges_estimate' as const;

export const BANK_CHARGES_ESTIMATE_LABEL = 'Cargos del banco (estimado)';

/**
 * Shown when a planned payment sits above the recorded debt and this cycle
 * has no statement import.
 */
export const statementOverRecordedMessage = (excess: number): string =>
  `El estado de cuenta pide más que lo registrado: +${formatCurrency(excess)}`;

export type CardObligationBreakdownRow = {
  key: typeof BANK_CHARGES_ESTIMATE_KEY;
  label: string;
  amount: number;
};

/**
 * Single period obligation for a card.
 * `amount: null` is unknown. `amount: 0` is explicit (paid or nothing due).
 * Total debt is never copied into `amount`.
 */
export type CardPeriodObligationBasis =
  | 'statement_no_interest'
  | 'minimum'
  | 'msi_installments'
  | 'planned_override'
  | 'none_declared';

export type CardPeriodObligationConfidence = 'exact' | 'estimated' | 'missing';

export type CardPeriodObligationGap = 'missing_statement_payoff';

export type CardPeriodObligation = {
  amount: number | null;
  basis: CardPeriodObligationBasis;
  confidence: CardPeriodObligationConfidence;
  gaps: CardPeriodObligationGap[];
  /** Part of `amount` that sits above the recorded debt. Omitted when there is none. */
  breakdown?: CardObligationBreakdownRow[];
  /**
   * Set with the breakdown when this cycle has no statement import.
   * Null when an import exists and the extra is still estimated bank charges.
   */
  overRecordedMessage?: string | null;
};

export type ResolveCardPeriodObligationInput = {
  /** Outstanding balance. Utilization only; never the period amount. */
  outstandingBalance: number;
  /** True when the payment date falls in the period being read. */
  dueInPeriod: boolean;
  /**
   * Remaining pago para no generar intereses, or a ledger/open-cycle
   * reconstruction of that figure. Null when no statement figure is known.
   * Zero means the statement (or reconstruction) says nothing is due.
   */
  statementPayoff?: number | null;
  statementIsEstimate?: boolean;
  /** Captured issuer minimum. Used only when statement payoff is unknown. */
  minimumPayment?: number | null;
  /** MSI installments due this period, when not already inside statement payoff. */
  msiInstallmentDue?: number | null;
  /** Scheduled calendar amount for this period (not a purchase). */
  scheduledAmount?: number | null;
  /** User override for this period. Positive amounts win over every other basis. */
  plannedOverride?: number | null;
  /** True when this cycle's figure comes from a statement import. */
  hasStatementImport?: boolean;
  /** User declared this cycle is $0. Distinct from a missing figure and from clearing a plan. */
  explicitZero?: boolean;
  /**
   * Fortnight payments that are not already subtracted from `statementPayoff`.
   * Statement figures are net of statement payments; this avoids counting them twice.
   */
  paymentsNotInPayoff?: number;
  /** Payments already applied. A covered remainder is paid, not missing. */
  paymentsApplied?: number;
};

const roundMoney = (value: number): number =>
  Math.round((Number(value) || 0) * 100) / 100;

const positiveMoneyOrNull = (
  value: number | null | undefined,
): number | null => {
  if (value == null || !Number.isFinite(value) || value <= 0) return null;
  return roundMoney(value);
};

/**
 * Minimum passed into `resolveCardPeriodObligation`.
 * A known statement payoff wins: the persisted minimum is not fed in.
 * Without a statement, the persisted capture is used. Never copies the
 * statement amount or total debt, and never invents a figure.
 */
export const minimumPaymentForPeriod = (input: {
  statementPayoff?: number | null;
  statementMinimum?: number | null;
  persistedMinimum?: number | null;
}): number | null => {
  const statementKnown =
    input.statementPayoff != null && Number.isFinite(input.statementPayoff);
  const fromStatement = positiveMoneyOrNull(input.statementMinimum);
  if (statementKnown) return fromStatement;
  return positiveMoneyOrNull(input.persistedMinimum) ?? fromStatement;
};

/**
 * Minimum exposed to Plan. The statement's own minimum wins over the
 * persisted capture. Missing stays null. Never copies the statement payoff.
 */
export const exposedMinimumDue = (input: {
  statementMinimum?: number | null;
  persistedMinimum?: number | null;
}): number | null =>
  positiveMoneyOrNull(input.statementMinimum) ??
  positiveMoneyOrNull(input.persistedMinimum);

/** Annual rate as a fraction. Missing or non-positive stays null. Never 36%. */
export const exposedAnnualRate = (
  value: number | null | undefined,
): number | null => {
  if (value == null || !Number.isFinite(value) || value <= 0) return null;
  return value;
};

const paidZero = (
  basis: CardPeriodObligationBasis,
): CardPeriodObligation => ({
  amount: 0,
  basis,
  confidence: 'exact',
  gaps: [],
});

export type PlannedOverDebtDetail = {
  breakdown: CardObligationBreakdownRow[];
  overRecordedMessage: string | null;
};

/**
 * Extra of a planned payment above recorded debt.
 * Payments reduce the recorded-debt portion first, then the extra.
 * The extra is not discarded: callers keep `planned − payments` as the amount.
 */
export const describePlannedOverDebt = (input: {
  planned: number;
  outstandingBalance: number;
  paymentsApplied?: number;
  hasStatementImport?: boolean;
}): PlannedOverDebtDetail => {
  const planned = roundMoney(Math.max(0, input.planned));
  const debt = roundMoney(Math.max(0, input.outstandingBalance));
  const paid = roundMoney(Math.max(0, input.paymentsApplied ?? 0));
  const extraGross = roundMoney(Math.max(planned - debt, 0));
  if (extraGross <= 0) {
    return { breakdown: [], overRecordedMessage: null };
  }
  const debtPortion = roundMoney(planned - extraGross);
  const paidTowardExtra = roundMoney(Math.max(paid - debtPortion, 0));
  const extraRemaining = roundMoney(Math.max(extraGross - paidTowardExtra, 0));
  if (extraRemaining <= 0) {
    return { breakdown: [], overRecordedMessage: null };
  }
  return {
    breakdown: [
      {
        key: BANK_CHARGES_ESTIMATE_KEY,
        label: BANK_CHARGES_ESTIMATE_LABEL,
        amount: extraRemaining,
      },
    ],
    overRecordedMessage: input.hasStatementImport
      ? null
      : statementOverRecordedMessage(extraRemaining),
  };
};

const withPlannedOverDebt = (
  obligation: CardPeriodObligation,
  detail: PlannedOverDebtDetail,
): CardPeriodObligation => {
  if (detail.breakdown.length === 0) return obligation;
  return {
    ...obligation,
    breakdown: detail.breakdown,
    overRecordedMessage: detail.overRecordedMessage,
  };
};

/**
 * $0 outstanding debt is obligation 0 for every basis except a planned
 * override. A plan above the recorded debt — including a $0 balance — is kept
 * in full. It is not reduced with min(planned, debt).
 * Otherwise: planned override → declared $0 → statement → minimum →
 * MSI / calendar → paid zero → missing (debt + due date, no figure) → explicit zero.
 */
export const resolveCardPeriodObligation = (
  input: ResolveCardPeriodObligationInput,
): CardPeriodObligation => {
  const paymentsApplied = roundMoney(Math.max(0, input.paymentsApplied ?? 0));
  const outstandingBalance = roundMoney(Math.max(0, input.outstandingBalance));
  const planned =
    input.plannedOverride != null && input.plannedOverride > 0
      ? roundMoney(input.plannedOverride)
      : null;

  if (planned != null) {
    const remaining = roundMoney(Math.max(planned - paymentsApplied, 0));
    if (remaining <= 0 && paymentsApplied > 0) {
      return paidZero('planned_override');
    }
    return withPlannedOverDebt(
      {
        amount: remaining,
        basis: 'planned_override',
        confidence: 'exact',
        gaps: [],
      },
      describePlannedOverDebt({
        planned,
        outstandingBalance,
        paymentsApplied,
        hasStatementImport: input.hasStatementImport === true,
      }),
    );
  }

  if (outstandingBalance <= 0) {
    return {
      amount: 0,
      basis: 'none_declared',
      confidence: 'exact',
      gaps: [],
    };
  }

  if (input.explicitZero) {
    return paidZero('none_declared');
  }

  if (input.statementPayoff != null && Number.isFinite(input.statementPayoff)) {
    const unnetted = roundMoney(Math.max(0, input.paymentsNotInPayoff ?? 0));
    const remaining = roundMoney(
      Math.max(input.statementPayoff - unnetted, 0),
    );
    if (remaining <= 0 && paymentsApplied > 0) {
      return paidZero('statement_no_interest');
    }
    if (remaining > 0) {
      return {
        amount: remaining,
        basis: 'statement_no_interest',
        confidence: input.statementIsEstimate ? 'estimated' : 'exact',
        gaps: [],
      };
    }
    return {
      amount: 0,
      basis: 'none_declared',
      confidence: 'exact',
      gaps: [],
    };
  }

  if (input.minimumPayment != null && input.minimumPayment > 0) {
    const remaining = roundMoney(
      Math.max(input.minimumPayment - paymentsApplied, 0),
    );
    if (remaining <= 0 && paymentsApplied > 0) {
      return paidZero('minimum');
    }
    if (remaining > 0) {
      return {
        amount: remaining,
        basis: 'minimum',
        confidence: 'exact',
        gaps: [],
      };
    }
  }

  const installment = roundMoney(
    Math.max(0, input.msiInstallmentDue ?? 0) +
      Math.max(0, input.scheduledAmount ?? 0),
  );
  if (installment > 0) {
    const remaining = roundMoney(Math.max(installment - paymentsApplied, 0));
    if (remaining <= 0 && paymentsApplied > 0) {
      return paidZero('msi_installments');
    }
    if (remaining > 0) {
      const fromCalendar =
        input.scheduledAmount != null && input.scheduledAmount > 0;
      return {
        amount: remaining,
        basis: 'msi_installments',
        confidence: fromCalendar ? 'exact' : 'estimated',
        gaps: [],
      };
    }
  }

  if (paymentsApplied > 0) {
    return paidZero('none_declared');
  }

  if (outstandingBalance > 0 && input.dueInPeriod) {
    return {
      amount: null,
      basis: 'none_declared',
      confidence: 'missing',
      gaps: ['missing_statement_payoff'],
    };
  }

  return {
    amount: 0,
    basis: 'none_declared',
    confidence: 'exact',
    gaps: [],
  };
};

export type PlannedOverrideStamp = {
  amount: number;
  /** Explicit $0. Distinct from a missing amount and from deleting the plan. */
  declaredZero?: boolean;
  updatedAt?: Date | string | number | null;
  createdAt?: Date | string | number | null;
};

const stampMillis = (value: Date | string | number | null | undefined): number => {
  if (value == null) return 0;
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  const time = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isFinite(time) ? time : 0;
};

/**
 * Last positive write wins. Array order is the timeline when amounts are bare
 * numbers. Stamped writes use updatedAt, then createdAt. A later period that
 * is not in the list does not erase an earlier write.
 * A declared $0 is not a positive amount; callers that need that flag use
 * `lastPlannedOverrideDecision`.
 */
export const lastPlannedOverrideWrite = (
  writes: readonly number[] | readonly PlannedOverrideStamp[],
): number | null => {
  if (writes.length === 0) return null;
  const first = writes[0];
  if (typeof first === 'number') {
    for (let index = writes.length - 1; index >= 0; index -= 1) {
      const amount = writes[index] as number;
      if (amount != null && amount > 0) return roundMoney(amount);
    }
    return null;
  }

  const ordered = [...(writes as readonly PlannedOverrideStamp[])].sort((a, b) => {
    const updated = stampMillis(a.updatedAt) - stampMillis(b.updatedAt);
    if (updated !== 0) return updated;
    return stampMillis(a.createdAt) - stampMillis(b.createdAt);
  });
  const last = ordered[ordered.length - 1];
  if (last == null || last.declaredZero === true) return null;
  if (last.amount > 0) return roundMoney(last.amount);
  return null;
};

/**
 * Latest stamp wins, including an explicit $0. The amount of a positive
 * winner goes through `lastPlannedOverrideWrite`.
 */
export const lastPlannedOverrideDecision = (
  writes: readonly PlannedOverrideStamp[],
): { amount: number | null; declaredZero: boolean } => {
  if (writes.length === 0) return { amount: null, declaredZero: false };
  const ordered = [...writes].sort((a, b) => {
    const updated = stampMillis(a.updatedAt) - stampMillis(b.updatedAt);
    if (updated !== 0) return updated;
    return stampMillis(a.createdAt) - stampMillis(b.createdAt);
  });
  const last = ordered[ordered.length - 1];
  if (last.declaredZero === true && !(last.amount > 0)) {
    return { amount: null, declaredZero: true };
  }
  return {
    amount: lastPlannedOverrideWrite([last]),
    declaredZero: false,
  };
};

export type DueItemObligationSource = {
  outstandingBalance?: number;
  nextDuePayment?: number;
  /** Null is unknown. Zero is an explicit corte figure. Omit to fall back to source. */
  statementPayoff?: number | null;
  obligationAmountSource?: CardObligationAmountSource;
  isEstimate?: boolean;
  plannedPayment?: number | null;
  declaredZero?: boolean;
  /** True when this cycle has a statement import. Defaults from `obligationAmountSource`. */
  hasStatementImport?: boolean;
  paymentsAppliedToStatement?: number;
  paymentsAppliedToFortnight?: number;
  minimumPayment?: number | null;
  /** MSI installment of this period when it is not already inside the statement. */
  msiInstallmentDue?: number | null;
};

const statementSource = (
  source: CardObligationAmountSource | undefined,
): boolean =>
  source === 'import' || source === 'ledger' || source === 'projection';

/**
 * Obligation inputs for a statement figure that is already net of payments.
 * With dated cuotas the resolver subtracts the payments itself, so they go back
 * in here, and the saved minimum does not replace a known figure.
 */
export const statementFigureInput = (input: {
  source: CardObligationAmountSource | undefined;
  /** Net of `paymentsApplied`. */
  payoff: number | null;
  paymentsApplied: number;
}): Pick<
  ResolveCardPeriodObligationInput,
  'statementPayoff' | 'scheduledAmount' | 'minimumPayment'
> =>
  input.source === 'scheduled_calendar'
    ? {
        statementPayoff: null,
        scheduledAmount: (input.payoff ?? 0) + input.paymentsApplied,
        minimumPayment: null,
      }
    : { statementPayoff: input.payoff };

/** Read model used by planner rows, liquidity, and MCP. */
export const dueItemToPeriodObligation = (
  item: DueItemObligationSource,
): CardPeriodObligation => {
  const source = item.obligationAmountSource;
  const statementPaid = item.paymentsAppliedToStatement ?? 0;
  const fortnightPaid = item.paymentsAppliedToFortnight ?? 0;
  const paymentsApplied = Math.max(statementPaid, fortnightPaid);
  const knownStatement = statementSource(source);
  const payoff =
    source === 'scheduled_calendar'
      ? (item.nextDuePayment ?? 0)
      : item.statementPayoff !== undefined
        ? item.statementPayoff
        : knownStatement
          ? (item.nextDuePayment ?? 0)
          : null;

  return resolveCardPeriodObligation({
    outstandingBalance: item.outstandingBalance ?? 0,
    dueInPeriod: true,
    minimumPayment: item.minimumPayment ?? null,
    ...statementFigureInput({ source, payoff, paymentsApplied: statementPaid }),
    statementIsEstimate:
      source === 'ledger' ||
      source === 'projection' ||
      item.isEstimate === true,
    msiInstallmentDue:
      source === 'scheduled_calendar' ? null : (item.msiInstallmentDue ?? null),
    plannedOverride: item.plannedPayment ?? null,
    explicitZero: item.declaredZero === true,
    hasStatementImport:
      item.hasStatementImport ?? item.obligationAmountSource === 'import',
    paymentsNotInPayoff: Math.max(0, fortnightPaid - statementPaid),
    paymentsApplied,
  });
};

export const periodObligationAmountOrZero = (
  obligation: CardPeriodObligation,
): number => (obligation.confidence === 'missing' ? 0 : (obligation.amount ?? 0));

/**
 * Prefill for Pagar / Registrar pago.
 * Missing stays empty (`null`). Explicit `0` is a real amount, never invented debt.
 */
export const periodObligationPrefillAmount = (
  obligation:
    | Pick<CardPeriodObligation, 'amount' | 'confidence'>
    | null
    | undefined,
): number | null => {
  if (obligation == null || obligation.confidence === 'missing') return null;
  if (obligation.amount == null) return null;
  return obligation.amount;
};

type ObligationCarrier = DueItemObligationSource & {
  plannerStatus?: PlannerCardPaymentStatusUi;
  effectiveAmount?: number;
  remainingPlannerAmount?: number;
  periodObligation?: CardPeriodObligation;
};

/** Writes the shared obligation and turns an unknown due into falta_dato. */
export const applyPeriodObligation = <T extends ObligationCarrier>(
  item: T,
): CardPeriodObligation => {
  const periodObligation = dueItemToPeriodObligation(item);
  item.periodObligation = periodObligation;
  const amount = periodObligation.amount ?? 0;
  if (periodObligation.confidence === 'missing') {
    item.plannerStatus = 'falta_dato';
    item.effectiveAmount = 0;
    item.remainingPlannerAmount = 0;
    return periodObligation;
  }

  item.effectiveAmount = amount;
  item.remainingPlannerAmount = amount;
  if (amount <= 0) {
    const paid =
      (item.paymentsAppliedToFortnight ?? 0) > 0 ||
      (item.paymentsAppliedToStatement ?? 0) > 0;
    item.plannerStatus = paid ? 'pagado' : 'sin_cargo';
  } else if (
    item.plannerStatus == null ||
    item.plannerStatus === 'falta_dato' ||
    item.plannerStatus === 'sin_cargo' ||
    item.plannerStatus === 'pagado'
  ) {
    item.plannerStatus = 'por_pagar';
  }
  return periodObligation;
};

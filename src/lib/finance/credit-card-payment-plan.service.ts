import prisma from '@/lib/prisma';
import {
  CardBankChargeReason,
  CardPaymentPlanScope,
  type FortnightPeriod,
} from '@/generated/prisma/client';
import type { OwnerFilter } from '@/lib/server/get-owner-context';
import { getCreditCardStatementByOwner } from '@/lib/finance/credit-card-statement.service';
import { isCreditWalletType } from '@/lib/finance/wallet-accounting';
import type {
  CreditCardPaymentPlanView,
  DuePaymentItem,
} from '@/types/catalog';
import {
  isPastStatementWindow,
  resolveCreditCardStatementWindow,
} from '@/lib/finance/card-statement-obligation';
import {
  formatCalendarDate,
  parseDateOnly,
  todayCalendarDate,
} from '@/lib/calendar-dates';
import {
  isStalePastDueGap,
  asOfForCardInFortnight,
  asOfForDueInMonth,
} from '@/lib/finance/card-obligation-cycle';
import {
  selectActivePlannedOverride,
  planAnchorCycle,
  statementCycleForFortnight,
  toStoredPaymentPlanWrite,
  writeCoversCycle,
  type CardPaymentPlanScopeKind,
} from '@/lib/finance/card-payment-plan-scope';
import {
  applyPlannerLayerToDueItems,
  buildPlannerFieldsFromStatement,
  sumPaymentsAppliedToFortnightByWallet,
  toCreditCardPaymentPlanView,
} from '@/lib/finance/card-planner-obligation.service';
import { paymentPlanFortnightKeys } from '@/lib/finance/card-payment-plan-fortnights';
import {
  getCurrentCalendarFortnightRef,
  getCalendarFortnightRefForYmd,
} from '@/lib/fortnight-calendar';
import { resolveOrCreateFortnight } from '@/lib/fortnights';
import { DomainError } from '@/lib/finance/domain-error';

export { getEffectiveCardPaymentAmount } from '@/lib/finance/credit-card-payment-plan.utils';

type PlannerFortnightKey = {
  year: number;
  month: number;
  period: FortnightPeriod;
};

const fortnightKey = (key: PlannerFortnightKey) =>
  `${key.year}-${key.month}-${key.period}`;

const planSelect = {
  id: true,
  planned_amount: true,
  declared_zero: true,
  scope: true,
  cycle_count: true,
  valid_until: true,
  anchor_statement_end: true,
  over_debt_reason: true,
  updated_at: true,
  created_at: true,
  fortnight_id: true,
  fortnight: { select: { year: true, month: true, period: true } },
} as const;

const toPrismaScope = (scope: CardPaymentPlanScopeKind): CardPaymentPlanScope => {
  if (scope === 'n_cycles') return CardPaymentPlanScope.N_CYCLES;
  if (scope === 'until_date') return CardPaymentPlanScope.UNTIL_DATE;
  return CardPaymentPlanScope.THIS_CYCLE;
};

export type UpsertCardPaymentPlanOptions = {
  declareZero?: boolean;
  scope?: CardPaymentPlanScopeKind;
  cycleCount?: number | null;
  validUntil?: string | null;
  overDebtReason?: CardBankChargeReason | null;
};

export type UpsertCardPaymentPlanResult = {
  credit_card_wallet_id: number;
  fortnight_id: number;
  planned_amount: { toString(): string } | number | string;
  declared_zero: boolean;
  scope: CardPaymentPlanScope | null;
  cycle_count: number | null;
  valid_until: Date | null;
  over_debt_reason: CardBankChargeReason | null;
  warning?: 'OVER_DEBT';
  excess?: number;
};

const roundMoney = (value: number): number => Math.round(value * 100) / 100;

const isCardBankChargeReason = (
  value: CardBankChargeReason | null | undefined,
): value is CardBankChargeReason =>
  value === CardBankChargeReason.INTEREST ||
  value === CardBankChargeReason.LATE_FEE ||
  value === CardBankChargeReason.OTHER;

export async function getCreditCardPaymentPlanViews(
  ownerFilter: OwnerFilter,
  walletId: number,
): Promise<CreditCardPaymentPlanView[]> {
  const card = await prisma.wallet.findFirst({
    where: { id: walletId, ...ownerFilter, active: true },
    select: {
      id: true,
      name: true,
      type: true,
      cutoff_day: true,
      due_day: true,
      minimum_payment: true,
    },
  });

  if (
    !card ||
    !isCreditWalletType(card.type) ||
    card.due_day == null ||
    card.cutoff_day == null
  ) {
    return [];
  }

  const now = new Date();
  const dueDay = card.due_day;
  const current = getCurrentCalendarFortnightRef(now);
  const currentPeriod = current.period;

  const keys: PlannerFortnightKey[] = paymentPlanFortnightKeys({
    now,
    dueDay,
    cutoffDay: card.cutoff_day,
  });

  const uniqueKeys = Array.from(
    new Map(keys.map((key) => [fortnightKey(key), key])).values(),
  );

  if (uniqueKeys.length === 0) {
    return [];
  }

  const fortnights = await prisma.fortnight.findMany({
    where: {
      ...ownerFilter,
      OR: uniqueKeys.map((key) => ({
        year: key.year,
        month: key.month,
        period: key.period,
      })),
    },
    select: {
      id: true,
      label: true,
      year: true,
      month: true,
      period: true,
    },
  });

  if (fortnights.length === 0) {
    return [];
  }

  const [plans, fortnightPayments] = await Promise.all([
    prisma.creditCardPaymentPlan.findMany({
      where: {
        credit_card_wallet_id: walletId,
        ...ownerFilter,
      },
      select: planSelect,
    }),
    Promise.all(
      fortnights.map(async (fortnight) => ({
        fortnightId: fortnight.id,
        total:
          (
            await sumPaymentsAppliedToFortnightByWallet(
              fortnight.id,
              fortnight,
              [{ walletId, cutoffDay: card.cutoff_day!, dueDay }],
              ownerFilter,
            )
          ).get(walletId) ?? 0,
      })),
    ),
  ]);

  const storedWrites = plans.map((plan) => toStoredPaymentPlanWrite(plan));
  const paymentsByFortnight = new Map(
    fortnightPayments.map((row) => [row.fortnightId, row.total]),
  );

  const todayYmd = todayCalendarDate();

  const views = await Promise.all(
    fortnights.map(async (fortnight) => {
      const asOf =
        asOfForCardInFortnight(fortnight, card.cutoff_day!, dueDay) ??
        asOfForDueInMonth(fortnight.year, fortnight.month, card.cutoff_day!, dueDay);
      const statement = await getCreditCardStatementByOwner(
        walletId,
        ownerFilter,
        asOf,
      );
      const window = resolveCreditCardStatementWindow(
        asOf,
        card.cutoff_day!,
        card.due_day!,
      );
      const active = selectActivePlannedOverride(
        storedWrites,
        {
          statementEnd: formatCalendarDate(window.statementEnd),
          statementDueDate: formatCalendarDate(window.statementDueDate),
        },
        { cutoffDay: card.cutoff_day!, dueDay: card.due_day! },
      );
      const plannedGross = active.plannedOverride;
      const explicitZero = active.explicitZero;
      const paymentsAppliedToFortnight =
        paymentsByFortnight.get(fortnight.id) ?? 0;

      const fields = buildPlannerFieldsFromStatement({
        fortnightId: fortnight.id,
        statement: {
          walletId: card.id,
          walletName: card.name,
          walletType: card.type,
          cutoffDay: card.cutoff_day!,
          dueDay: card.due_day!,
          window,
          lastStatementBalance: statement.last_statement_balance,
          projectedStatementInstallmentsTotal: statement.projected_installments_total,
          datedInstallmentsTotal: statement.dated_installments_total,
          paymentsAppliedToStatement: statement.payments_applied_to_statement,
          importedTotalDue: statement.imported_statement_total,
          outstandingBalance: statement.outstanding_balance,
          currentCyclePurchasesTotal: statement.current_cycle_purchases,
          asOfYmd: todayYmd,
          persistedMinimumPayment:
            card.minimum_payment == null ? null : Number(card.minimum_payment),
          isPastCycle: isPastStatementWindow(window, todayYmd),
        },
        plannedGrossAmount: plannedGross,
        paymentsAppliedToFortnight,
        todayYmd,
        explicitZero,
      });

      const view = toCreditCardPaymentPlanView({
        fortnight,
        isCurrentFortnight:
          fortnight.year === current.year &&
          fortnight.month === current.month &&
          fortnight.period === currentPeriod,
        fields,
      });
      return {
        ...view,
        planScope: active.scope,
        planCycleCount: active.cycleCount,
        planValidUntil: active.validUntil,
        overDebtReason: active.overDebtReason,
      };
    }),
  );

  return views
    .filter(
      (view) =>
        !isStalePastDueGap({
          statementDueDate: view.statementDueDate,
          cutoffDay: card.cutoff_day!,
          dueDay,
          plannerStatus: view.plannerStatus,
          paymentsAppliedToStatement: view.paymentsAppliedToStatement,
          paymentsAppliedToFortnight: view.paymentsAppliedToFortnight,
          nextDuePayment: view.effectiveAmount,
          periodObligation: view.periodObligation,
          obligationAmountSource: view.obligationAmountSource,
          declaredZero: view.declaredZero,
          today: now,
        }),
    )
    .sort((a, b) => {
    if (a.year !== b.year) return a.year - b.year;
    if (a.month !== b.month) return a.month - b.month;
    if (a.period === b.period) return 0;
    return a.period === 'FIRST' ? -1 : 1;
  });
}

/** @deprecated Use applyPlannerLayerToDueItems from card-planner-obligation.service */
export async function attachPlannedPaymentsToDueItems(
  items: DuePaymentItem[],
  fortnightId: number | null | undefined,
  ownerFilter: OwnerFilter,
): Promise<void> {
  await applyPlannerLayerToDueItems(items, fortnightId, ownerFilter);
}

export async function resolveFortnightIdForDate(
  ownerFilter: OwnerFilter,
  asOf: Date,
): Promise<number | null> {
  const { year, month, period } = getCalendarFortnightRefForYmd(
    formatCalendarDate(asOf),
  );

  const fortnight = await prisma.fortnight.findFirst({
    where: {
      ...ownerFilter,
      year,
      month,
      period,
    },
    select: { id: true },
  });

  return fortnight?.id ?? null;
}

/**
 * A quincena holds one planned amount per card. Until MIC-46 the 1ª showed the
 * statement due at the end of its own month, so its row can be for that one. Before
 * saving an amount for the statement now due there, that row moves to the quincena
 * where its statement is due.
 */
async function keepPlanOfOtherStatement(
  ownerFilter: OwnerFilter,
  fortnightId: number,
  walletId: number,
  statementEnd: string,
  card: { cutoffDay: number; dueDay: number },
): Promise<void> {
  const plan = await prisma.creditCardPaymentPlan.findFirst({
    where: { credit_card_wallet_id: walletId, fortnight_id: fortnightId, ...ownerFilter },
    select: planSelect,
  });
  if (!plan) return;
  const saved = planAnchorCycle(toStoredPaymentPlanWrite(plan), card.cutoffDay, card.dueDay);
  if (saved == null || saved.statementEnd === statementEnd) return;
  const { year, month, period } = getCalendarFortnightRefForYmd(saved.statementDueDate);
  const target = await resolveOrCreateFortnight({
    ownerType: ownerFilter.user_id != null ? 'user' : 'house',
    ownerId: (ownerFilter.user_id ?? ownerFilter.house_id)!,
    year,
    month,
    period,
  });
  if (target.id === fortnightId) return;
  const taken = await prisma.creditCardPaymentPlan.findFirst({
    where: { credit_card_wallet_id: walletId, fortnight_id: target.id, ...ownerFilter },
    select: { id: true, updated_at: true },
  });
  // Both are for the same statement: the last one saved is the one in force.
  if (taken && taken.updated_at >= plan.updated_at) return;
  await prisma.$transaction([
    ...(taken ? [prisma.creditCardPaymentPlan.delete({ where: { id: taken.id } })] : []),
    prisma.creditCardPaymentPlan.update({
      where: { id: plan.id },
      data: { fortnight_id: target.id, anchor_statement_end: parseDateOnly(saved.statementEnd) },
    }),
  ]);
}

export async function upsertCreditCardPaymentPlan(
  ownerFilter: OwnerFilter,
  fortnightId: number,
  walletId: number,
  plannedAmount: number,
  options?: UpsertCardPaymentPlanOptions,
): Promise<UpsertCardPaymentPlanResult> {
  const [fortnight, wallet] = await Promise.all([
    prisma.fortnight.findFirst({
      where: { id: fortnightId, ...ownerFilter },
      select: { id: true, year: true, month: true, period: true },
    }),
    prisma.wallet.findFirst({
      where: { id: walletId, ...ownerFilter, active: true },
      select: {
        id: true,
        type: true,
        amount: true,
        cutoff_day: true,
        due_day: true,
      },
    }),
  ]);

  if (!fortnight) {
    throw new DomainError('FORTNIGHT_NOT_FOUND', 'Quincena no encontrada');
  }

  if (!wallet || !isCreditWalletType(wallet.type)) {
    throw new DomainError('WALLET_NOT_FOUND', 'Tarjeta no encontrada');
  }

  const declareZero = options?.declareZero === true;
  const scope = options?.scope ?? 'this_cycle';
  if (scope === 'n_cycles' && (options?.cycleCount == null || options.cycleCount < 1)) {
    throw new DomainError('SCOPE_INVALID', 'Indica cuántos cortes cubre el pago planeado.');
  }
  if (scope === 'until_date' && !options?.validUntil) {
    throw new DomainError('SCOPE_INVALID', 'Indica la fecha hasta la que aplica el pago planeado.');
  }
  const outstandingBalance = Number(wallet.amount);
  if (!declareZero && plannedAmount <= 0) {
    throw new DomainError('AMOUNT_INVALID', 'El monto planeado debe ser mayor a 0. Quita el monto planeado si no quieres un override.');
  }
  const overDebt = !declareZero && plannedAmount > outstandingBalance;
  const overDebtReason = overDebt ? options?.overDebtReason ?? null : null;
  if (overDebt && !isCardBankChargeReason(overDebtReason)) {
    throw new DomainError(
      'OVER_DEBT_REASON_REQUIRED',
      'El monto planeado supera la deuda registrada. Indica el motivo del cargo del banco.',
      400,
    );
  }

  const isUserContext = ownerFilter.user_id !== null;
  const storedAmount = declareZero ? 0 : plannedAmount;
  const cycle =
    wallet.cutoff_day != null && wallet.due_day != null
      ? statementCycleForFortnight(
          fortnight.year,
          fortnight.month,
          fortnight.period,
          wallet.cutoff_day,
          wallet.due_day,
        )
      : null;
  if (cycle) {
    await keepPlanOfOtherStatement(ownerFilter, fortnight.id, walletId, cycle.statementEnd, {
      cutoffDay: wallet.cutoff_day!,
      dueDay: wallet.due_day!,
    });
  }
  const anchorStatementEnd = cycle ? parseDateOnly(cycle.statementEnd) : null;
  const scopeData = {
    scope: toPrismaScope(scope),
    cycle_count: scope === 'n_cycles' ? options?.cycleCount ?? null : null,
    valid_until:
      scope === 'until_date' && options?.validUntil
        ? parseDateOnly(options.validUntil)
        : null,
    anchor_statement_end: anchorStatementEnd,
  };

  const saved = await prisma.creditCardPaymentPlan.upsert({
    where: {
      credit_card_wallet_id_fortnight_id: {
        credit_card_wallet_id: walletId,
        fortnight_id: fortnightId,
      },
    },
    create: {
      credit_card_wallet_id: walletId,
      fortnight_id: fortnightId,
      planned_amount: storedAmount,
      declared_zero: declareZero,
      ...scopeData,
      over_debt_reason: overDebtReason,
      user_id: isUserContext ? ownerFilter.user_id : null,
      house_id: !isUserContext ? ownerFilter.house_id : null,
    },
    update: {
      planned_amount: storedAmount,
      declared_zero: declareZero,
      ...scopeData,
      over_debt_reason: overDebtReason,
    },
    select: {
      credit_card_wallet_id: true,
      fortnight_id: true,
      planned_amount: true,
      declared_zero: true,
      scope: true,
      cycle_count: true,
      valid_until: true,
      over_debt_reason: true,
    },
  });

  if (!overDebt) return saved;

  return {
    ...saved,
    warning: 'OVER_DEBT',
    excess: roundMoney(plannedAmount - outstandingBalance),
  };
}

/**
 * Removes the planned amounts of the statement due in the quincena. With `planId`,
 * those of the statement that row is for, whatever quincena it was saved in.
 */
export async function clearCreditCardPaymentPlan(
  ownerFilter: OwnerFilter,
  fortnightId: number,
  walletId: number,
  planId?: number,
) {
  const fortnight = await prisma.fortnight.findFirst({
    where: { id: fortnightId, ...ownerFilter },
    select: { id: true, year: true, month: true, period: true },
  });

  if (!fortnight) {
    throw new DomainError('FORTNIGHT_NOT_FOUND', 'Quincena no encontrada');
  }

  const wallet = await prisma.wallet.findFirst({
    where: { id: walletId, ...ownerFilter },
    select: { cutoff_day: true, due_day: true },
  });

  const plans = await prisma.creditCardPaymentPlan.findMany({
    where: {
      credit_card_wallet_id: walletId,
      ...ownerFilter,
    },
    select: planSelect,
  });

  if (wallet?.cutoff_day == null || wallet.due_day == null) {
    await prisma.creditCardPaymentPlan.deleteMany({
      where: {
        fortnight_id: fortnightId,
        credit_card_wallet_id: walletId,
        ...ownerFilter,
      },
    });
    return;
  }

  const card = { cutoffDay: wallet.cutoff_day, dueDay: wallet.due_day };
  const named = plans.find((plan) => plan.id === planId);
  const target =
    (named && planAnchorCycle(toStoredPaymentPlanWrite(named), card.cutoffDay, card.dueDay)) ??
    statementCycleForFortnight(
      fortnight.year,
      fortnight.month,
      fortnight.period,
      card.cutoffDay,
      card.dueDay,
    );
  const ids = plans
    .filter(
      (plan) =>
        plan === named || writeCoversCycle(toStoredPaymentPlanWrite(plan), target, card),
    )
    .map((plan) => plan.id);

  await prisma.creditCardPaymentPlan.deleteMany({
    where: {
      credit_card_wallet_id: walletId,
      ...ownerFilter,
      id: { in: ids },
    },
  });
}

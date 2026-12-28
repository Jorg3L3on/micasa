import { cache } from 'react';
import prisma from '@/lib/prisma';
import { ownerMonthKey, requestMemo } from '@/lib/server/request-memo';
import { PaymentMethodType, type Prisma } from '@/generated/prisma/client';
import {
  formatCalendarDate,
  parseCalendarDate,
  todayCalendarDate,
} from '@/lib/calendar-dates';
import type { OwnerFilter } from '@/lib/server/get-owner-context';
import type {
  CreateCreditCardInstallmentPlanInput,
  UpdateCreditCardInstallmentPlanInput,
} from '@/schemas/credit-card-installment-plan.schema';
import { ensureCreditWalletType } from '@/lib/finance/wallet-accounting';
import { applyWalletAmountDelta } from '@/lib/finance/wallet-accounting';
import {
  defaultNextDueDateForCard,
  formatPlanEndMonthLabel,
  generateInstallmentPlanPayments,
} from '@/lib/finance/credit-card-installment-plan-schedule';
import {
  resolvePlanRemainingBalance,
  roundMoney,
} from '@/lib/finance/credit-card-msi-period-due';
import { DomainError } from '@/lib/finance/domain-error';
import {
  cardPaymentMatchWindow,
  pickCardPaymentMatch,
} from '@/lib/finance/card-payment-match';

export type CreditCardInstallmentPlanPaymentItem = {
  id: number;
  sequence: number;
  dueDate: string;
  amount: number;
  status: 'SCHEDULED' | 'PAID';
  paidAt: string | null;
};

export type CreditCardInstallmentPlanItem = {
  id: number;
  creditCardWalletId: number;
  name: string;
  installmentAmount: number;
  totalInstallments: number;
  paidInstallments: number;
  currentInstallment: number;
  remainingInstallments: number;
  /** Sum of unpaid cuotas (exact cents). Informative; not the period payment. */
  remainingBalance: number;
  progressPct: number;
  alreadyInCardBalance: boolean;
  status: 'ACTIVE' | 'COMPLETED';
  endMonthLabel: string;
  nextDueDate: string | null;
  payments: CreditCardInstallmentPlanPaymentItem[];
};

const creditCardWalletTypes: PaymentMethodType[] = [
  PaymentMethodType.CREDIT_CARD,
  PaymentMethodType.DEPARTMENT_STORE_CARD,
];

function decimalToNumber(value: unknown): number {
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
}

const mapPayment = (row: {
  id: number;
  sequence: number;
  due_date: Date;
  amount: unknown;
  status: 'SCHEDULED' | 'PAID';
  paid_at: Date | null;
}): CreditCardInstallmentPlanPaymentItem => ({
  id: row.id,
  sequence: row.sequence,
  dueDate: formatCalendarDate(row.due_date),
  amount: decimalToNumber(row.amount),
  status: row.status,
  paidAt: row.paid_at ? formatCalendarDate(row.paid_at) : null,
});

const mapPlan = (row: {
  id: number;
  credit_card_wallet_id: number;
  name: string;
  installment_amount: unknown;
  total_installments: number;
  paid_installments: number;
  already_in_card_balance: boolean;
  status: 'ACTIVE' | 'COMPLETED';
  payments: Array<Parameters<typeof mapPayment>[0]>;
}): CreditCardInstallmentPlanItem => {
  const payments = row.payments
    .map(mapPayment)
    .sort((a, b) => a.sequence - b.sequence);
  const scheduled = payments.filter((p) => p.status === 'SCHEDULED');
  const nextDueDate = scheduled[0]?.dueDate ?? null;
  const lastPayment = payments[payments.length - 1];
  const endMonthLabel = lastPayment
    ? formatPlanEndMonthLabel(lastPayment.dueDate)
    : '';
  const currentInstallment =
    row.status === 'COMPLETED'
      ? row.total_installments
      : row.paid_installments + 1;
  const remainingInstallments = scheduled.length;
  const remainingBalance = resolvePlanRemainingBalance({
    scheduledAmounts: scheduled.map((payment) => payment.amount),
    monthlyAmount: decimalToNumber(row.installment_amount),
    remainingCount: remainingInstallments,
  });
  const progressPct = Math.round(
    (row.paid_installments / row.total_installments) * 100,
  );

  return {
    id: row.id,
    creditCardWalletId: row.credit_card_wallet_id,
    name: row.name,
    installmentAmount: decimalToNumber(row.installment_amount),
    totalInstallments: row.total_installments,
    paidInstallments: row.paid_installments,
    currentInstallment,
    remainingInstallments,
    remainingBalance,
    progressPct,
    alreadyInCardBalance: row.already_in_card_balance,
    status: row.status,
    endMonthLabel,
    nextDueDate,
    payments,
  };
};

async function assertCreditCardWallet(
  walletId: number,
  ownerFilter: OwnerFilter,
) {
  const wallet = await prisma.wallet.findFirst({
    where: {
      id: walletId,
      ...ownerFilter,
      type: { in: creditCardWalletTypes },
    },
    select: {
      id: true,
      type: true,
      user_id: true,
      house_id: true,
      due_day: true,
      amount: true,
      credit_limit: true,
    },
  });

  if (!wallet) {
    throw new DomainError('WALLET_NOT_FOUND', 'Tarjeta no encontrada');
  }

  ensureCreditWalletType(wallet);
  return wallet;
}

const planInclude = {
  payments: {
    orderBy: { sequence: 'asc' as const },
  },
};

export async function listInstallmentPlansForCard(
  walletId: number,
  ownerFilter: OwnerFilter,
  options?: { activeOnly?: boolean },
): Promise<CreditCardInstallmentPlanItem[]> {
  await assertCreditCardWallet(walletId, ownerFilter);

  const rows = await prisma.creditCardInstallmentPlan.findMany({
    where: {
      credit_card_wallet_id: walletId,
      ...ownerFilter,
      ...(options?.activeOnly ? { status: 'ACTIVE' } : {}),
    },
    include: planInclude,
    orderBy: [{ status: 'asc' }, { created_at: 'desc' }],
  });

  return rows.map(mapPlan);
}

export async function createInstallmentPlan(
  walletId: number,
  ownerFilter: OwnerFilter,
  input: CreateCreditCardInstallmentPlanInput,
): Promise<CreditCardInstallmentPlanItem> {
  const wallet = await assertCreditCardWallet(walletId, ownerFilter);

  const nextDueDate =
    input.next_due_date ??
    (wallet.due_day != null
      ? defaultNextDueDateForCard(wallet.due_day)
      : todayCalendarDate());

  const generated = generateInstallmentPlanPayments({
    installmentAmount: input.installment_amount,
    totalInstallments: input.total_installments,
    paidInstallments: input.paid_installments,
    nextDueDate,
    issuerRemainingBalance: input.issuer_remaining_balance,
  });

  const scheduledTotal = roundMoney(
    generated
      .filter((payment) => payment.status === 'SCHEDULED')
      .reduce((sum, payment) => sum + payment.amount, 0),
  );
  const debtDelta = input.already_in_card_balance ? 0 : scheduledTotal;

  if (
    !input.already_in_card_balance &&
    wallet.credit_limit != null &&
    decimalToNumber(wallet.amount) + debtDelta >
      decimalToNumber(wallet.credit_limit)
  ) {
    throw new DomainError('INSUFFICIENT_CREDIT', 'El saldo restante del plan supera el crédito disponible');
  }

  const plan = await prisma.$transaction(async (tx) => {
    const created = await tx.creditCardInstallmentPlan.create({
      data: {
        credit_card_wallet_id: walletId,
        name: input.name.trim(),
        installment_amount: input.installment_amount,
        total_installments: input.total_installments,
        paid_installments: input.paid_installments,
        already_in_card_balance: input.already_in_card_balance,
        status:
          input.paid_installments >= input.total_installments
            ? 'COMPLETED'
            : 'ACTIVE',
        user_id: wallet.user_id,
        house_id: wallet.house_id,
        payments: {
          create: generated.map((payment) => ({
            sequence: payment.sequence,
            due_date: payment.dueDate,
            amount: payment.amount,
            status: payment.status,
            ...(payment.status === 'PAID' ? { paid_at: new Date() } : {}),
          })),
        },
      },
      include: planInclude,
    });

    if (debtDelta > 0) {
      await applyWalletAmountDelta(tx, walletId, debtDelta);
    }

    return created;
  });

  return mapPlan(plan);
}

function firstScheduledDueDateYmd(
  payments: Array<{ status: 'SCHEDULED' | 'PAID'; due_date: Date }>,
): string | null {
  const scheduled = payments
    .filter((payment) => payment.status === 'SCHEDULED')
    .sort((a, b) => a.due_date.getTime() - b.due_date.getTime());
  return scheduled[0] ? formatCalendarDate(scheduled[0].due_date) : null;
}

function hasStructuralPlanChanges(
  existing: {
    installment_amount: unknown;
    total_installments: number;
    paid_installments: number;
    already_in_card_balance: boolean;
    payments: Array<{
      status: 'SCHEDULED' | 'PAID';
      due_date: Date;
      amount: unknown;
    }>;
  },
  input: UpdateCreditCardInstallmentPlanInput,
  nextDueDate: string,
): boolean {
  if (decimalToNumber(existing.installment_amount) !== input.installment_amount) {
    return true;
  }
  if (existing.total_installments !== input.total_installments) {
    return true;
  }
  if (existing.paid_installments !== input.paid_installments) {
    return true;
  }
  if (existing.already_in_card_balance !== input.already_in_card_balance) {
    return true;
  }

  const existingNextDue = firstScheduledDueDateYmd(existing.payments);
  if (existingNextDue !== nextDueDate) return true;

  if (input.issuer_remaining_balance !== undefined) {
    const scheduledSum = roundMoney(
      existing.payments
        .filter((payment) => payment.status === 'SCHEDULED')
        .reduce((sum, payment) => sum + decimalToNumber(payment.amount), 0),
    );
    const target =
      input.issuer_remaining_balance == null
        ? roundMoney(
            input.installment_amount *
              (input.total_installments - input.paid_installments),
          )
        : roundMoney(input.issuer_remaining_balance);
    if (scheduledSum !== target) return true;
  }

  return false;
}

export async function updateInstallmentPlan(
  planId: number,
  walletId: number,
  ownerFilter: OwnerFilter,
  input: UpdateCreditCardInstallmentPlanInput,
): Promise<CreditCardInstallmentPlanItem> {
  const wallet = await assertCreditCardWallet(walletId, ownerFilter);

  const existing = await prisma.creditCardInstallmentPlan.findFirst({
    where: {
      id: planId,
      credit_card_wallet_id: walletId,
      ...ownerFilter,
    },
    include: planInclude,
  });

  if (!existing) {
    throw new DomainError('NOT_FOUND', 'Plan de cuotas no encontrado');
  }

  const nextDueDate =
    input.next_due_date ??
    firstScheduledDueDateYmd(existing.payments) ??
    (wallet.due_day != null
      ? defaultNextDueDateForCard(wallet.due_day)
      : todayCalendarDate());

  const structuralChanges = hasStructuralPlanChanges(
    existing,
    input,
    nextDueDate,
  );

  if (!structuralChanges) {
    if (existing.name.trim() === input.name.trim()) {
      return mapPlan(existing);
    }

    const updated = await prisma.creditCardInstallmentPlan.update({
      where: { id: planId },
      data: { name: input.name.trim() },
      include: planInclude,
    });
    return mapPlan(updated);
  }

  const generated = generateInstallmentPlanPayments({
    installmentAmount: input.installment_amount,
    totalInstallments: input.total_installments,
    paidInstallments: input.paid_installments,
    nextDueDate,
    issuerRemainingBalance: input.issuer_remaining_balance,
  });

  const existingBySequence = new Map(
    existing.payments.map((payment) => [payment.sequence, payment]),
  );

  const oldScheduledTotal = existing.payments
    .filter((payment) => payment.status === 'SCHEDULED')
    .reduce((sum, payment) => sum + decimalToNumber(payment.amount), 0);

  const newScheduledTotal = roundMoney(
    generated
      .filter((payment) => payment.status === 'SCHEDULED')
      .reduce((sum, payment) => sum + payment.amount, 0),
  );

  const oldDebtContribution = existing.already_in_card_balance
    ? 0
    : oldScheduledTotal;
  const newDebtContribution = input.already_in_card_balance
    ? 0
    : newScheduledTotal;
  const debtDelta = newDebtContribution - oldDebtContribution;

  if (
    debtDelta > 0 &&
    wallet.credit_limit != null &&
    decimalToNumber(wallet.amount) + debtDelta >
      decimalToNumber(wallet.credit_limit)
  ) {
    throw new DomainError('INSUFFICIENT_CREDIT', 'El saldo restante del plan supera el crédito disponible');
  }

  const plan = await prisma.$transaction(async (tx) => {
    await tx.creditCardInstallmentPlanPayment.deleteMany({
      where: { plan_id: planId },
    });

    const updated = await tx.creditCardInstallmentPlan.update({
      where: { id: planId },
      data: {
        name: input.name.trim(),
        installment_amount: input.installment_amount,
        total_installments: input.total_installments,
        paid_installments: input.paid_installments,
        already_in_card_balance: input.already_in_card_balance,
        status:
          input.paid_installments >= input.total_installments
            ? 'COMPLETED'
            : 'ACTIVE',
        payments: {
          create: generated.map((payment) => {
            const previous = existingBySequence.get(payment.sequence);
            // Its statement still counts it, so an edit does not move it.
            const settled =
              payment.status === 'PAID' && previous?.settled_at ? previous : null;
            return {
              sequence: payment.sequence,
              due_date: settled?.due_date ?? payment.dueDate,
              amount: settled?.amount ?? payment.amount,
              status: payment.status,
              ...(payment.status === 'PAID'
                ? {
                    paid_at: previous?.paid_at ?? new Date(),
                    settled_at: previous?.settled_at ?? null,
                    ...(previous?.credit_card_payment_id != null
                      ? {
                          credit_card_payment_id:
                            previous.credit_card_payment_id,
                        }
                      : {}),
                  }
                : {}),
            };
          }),
        },
      },
      include: planInclude,
    });

    if (debtDelta !== 0) {
      await applyWalletAmountDelta(tx, walletId, debtDelta);
    }

    return updated;
  });

  return mapPlan(plan);
}

export async function deleteInstallmentPlan(
  planId: number,
  walletId: number,
  ownerFilter: OwnerFilter,
): Promise<void> {
  const existing = await prisma.creditCardInstallmentPlan.findFirst({
    where: {
      id: planId,
      credit_card_wallet_id: walletId,
      ...ownerFilter,
    },
    include: {
      payments: { where: { status: 'SCHEDULED' }, select: { amount: true } },
    },
  });

  if (!existing) {
    throw new DomainError('NOT_FOUND', 'Plan de cuotas no encontrado');
  }

  const scheduledTotal = existing.payments.reduce(
    (sum, p) => sum + decimalToNumber(p.amount),
    0,
  );

  await prisma.$transaction(async (tx) => {
    await tx.creditCardInstallmentPlan.delete({ where: { id: planId } });

    if (!existing.already_in_card_balance && scheduledTotal > 0) {
      await applyWalletAmountDelta(tx, walletId, -scheduledTotal);
    }
  });
}

/**
 * A plan paid off early: every pending cuota is paid and the plan is complete.
 * Past statements keep the ones that were theirs (`settled_at`).
 * The card's debt does not change here; the payment that covered it lowers it.
 */
export async function settleInstallmentPlan(
  planId: number,
  walletId: number,
  ownerFilter: OwnerFilter,
): Promise<CreditCardInstallmentPlanItem> {
  const existing = await prisma.creditCardInstallmentPlan.findFirst({
    where: { id: planId, credit_card_wallet_id: walletId, ...ownerFilter },
    select: { id: true, total_installments: true },
  });
  if (!existing) {
    throw new DomainError('NOT_FOUND', 'Plan de cuotas no encontrado');
  }

  const plan = await prisma.$transaction(async (tx) => {
    await tx.creditCardInstallmentPlanPayment.updateMany({
      where: { plan_id: planId, status: 'SCHEDULED' },
      data: {
        status: 'PAID',
        paid_at: new Date(),
        settled_at: parseCalendarDate(todayCalendarDate()),
      },
    });
    return tx.creditCardInstallmentPlan.update({
      where: { id: planId },
      data: { status: 'COMPLETED', paid_installments: existing.total_installments },
      include: planInclude,
    });
  });
  return mapPlan(plan);
}

/**
 * Undo of {@link settleInstallmentPlan}: the cuotas it closed are pending again.
 * The ones a card payment covered stay paid, and the card's debt does not change.
 */
export async function undoSettleInstallmentPlan(
  planId: number,
  walletId: number,
  ownerFilter: OwnerFilter,
): Promise<CreditCardInstallmentPlanItem> {
  const existing = await prisma.creditCardInstallmentPlan.findFirst({
    where: {
      id: planId,
      credit_card_wallet_id: walletId,
      ...ownerFilter,
      payments: { some: { settled_at: { not: null } } },
    },
    select: { id: true },
  });
  if (!existing) {
    throw new DomainError('NOT_FOUND', 'Plan de cuotas no encontrado');
  }

  const plan = await prisma.$transaction(async (tx) => {
    await tx.creditCardInstallmentPlanPayment.updateMany({
      where: { plan_id: planId, settled_at: { not: null } },
      data: { status: 'SCHEDULED', paid_at: null, settled_at: null },
    });
    const paid = await tx.creditCardInstallmentPlanPayment.count({
      where: { plan_id: planId, status: 'PAID' },
    });
    return tx.creditCardInstallmentPlan.update({
      where: { id: planId },
      data: { status: 'ACTIVE', paid_installments: paid },
      include: planInclude,
    });
  });
  return mapPlan(plan);
}

export async function markInstallmentPlanPaymentPaid(
  paymentId: number,
  creditCardPaymentId?: number,
): Promise<CreditCardInstallmentPlanPaymentItem | null> {
  return prisma.$transaction((tx) =>
    markInstallmentPlanPaymentPaidInTx(tx, paymentId, creditCardPaymentId),
  );
}

async function markInstallmentPlanPaymentPaidInTx(
  tx: Prisma.TransactionClient,
  paymentId: number,
  creditCardPaymentId?: number,
): Promise<CreditCardInstallmentPlanPaymentItem | null> {
  const existing = await tx.creditCardInstallmentPlanPayment.findUnique({
    where: { id: paymentId },
    include: { plan: { select: { id: true, total_installments: true } } },
  });

  if (!existing || existing.status === 'PAID') {
    return null;
  }

  const updated = await tx.creditCardInstallmentPlanPayment.update({
    where: { id: paymentId },
    data: {
      status: 'PAID',
      paid_at: new Date(),
      ...(creditCardPaymentId != null
        ? { credit_card_payment_id: creditCardPaymentId }
        : {}),
    },
  });

  const remaining = await tx.creditCardInstallmentPlanPayment.count({
    where: { plan_id: existing.plan_id, status: 'SCHEDULED' },
  });

  if (remaining === 0) {
    await tx.creditCardInstallmentPlan.update({
      where: { id: existing.plan_id },
      data: {
        status: 'COMPLETED',
        paid_installments: existing.plan.total_installments,
      },
    });
  } else {
    const paidCount = await tx.creditCardInstallmentPlanPayment.count({
      where: { plan_id: existing.plan_id, status: 'PAID' },
    });
    await tx.creditCardInstallmentPlan.update({
      where: { id: existing.plan_id },
      data: { paid_installments: paidCount },
    });
  }

  return mapPayment(updated);
}

/**
 * Marks the MSI cuota a card payment settles (due ±7 days, see
 * {@link pickCardPaymentMatch}). Runs on the payment's transaction so the
 * payment and the match commit together.
 */
export async function coverInstallmentPlanPaymentForCardPayment(
  tx: Prisma.TransactionClient,
  walletId: number,
  ownerFilter: OwnerFilter,
  paidAtYmd: string,
  amount: number,
  creditCardPaymentId?: number,
): Promise<CreditCardInstallmentPlanPaymentItem | null> {
  const candidates = await tx.creditCardInstallmentPlanPayment.findMany({
    where: {
      status: 'SCHEDULED',
      due_date: cardPaymentMatchWindow(paidAtYmd),
      plan: {
        credit_card_wallet_id: walletId,
        ...ownerFilter,
        status: 'ACTIVE',
      },
    },
    orderBy: [{ due_date: 'asc' }, { id: 'asc' }],
  });

  const target = pickCardPaymentMatch(
    candidates.map((row) => ({ id: row.id, amount: decimalToNumber(row.amount) })),
    amount,
  );
  if (!target) {
    return null;
  }

  return markInstallmentPlanPaymentPaidInTx(tx, target.id, creditCardPaymentId);
}

export type PlannerInstallmentPlanPaymentItem = {
  id: number;
  planId: number;
  planName: string;
  walletId: number;
  walletName: string;
  providerIconKey: string | null;
  dueDate: string;
  amount: number;
  sequence: number;
  status: 'SCHEDULED' | 'PAID';
};

/** Scheduled MSI plan rows with dueDate in the planner month (all cuotas, not only next). */
async function listInstallmentPlanPaymentsForPlannerMonthImpl(
  ownerFilter: OwnerFilter,
  year: number,
  month: number,
): Promise<PlannerInstallmentPlanPaymentItem[]> {
  const from = new Date(Date.UTC(year, month - 1, 1));
  const to = new Date(Date.UTC(year, month, 0, 23, 59, 59, 999));

  const rows = await prisma.creditCardInstallmentPlanPayment.findMany({
    where: {
      status: 'SCHEDULED',
      due_date: { gte: from, lte: to },
      plan: {
        ...ownerFilter,
        status: 'ACTIVE',
        credit_card_wallet: {
          active: true,
          type: { in: creditCardWalletTypes },
        },
      },
    },
    include: {
      plan: {
        select: {
          id: true,
          name: true,
          credit_card_wallet: {
            select: { id: true, name: true, provider_icon_key: true },
          },
        },
      },
    },
    orderBy: [{ due_date: 'asc' }, { sequence: 'asc' }],
  });

  return rows.map((row) => ({
    id: row.id,
    planId: row.plan.id,
    planName: row.plan.name,
    walletId: row.plan.credit_card_wallet.id,
    walletName: row.plan.credit_card_wallet.name,
    providerIconKey: row.plan.credit_card_wallet.provider_icon_key ?? null,
    dueDate: formatCalendarDate(row.due_date),
    amount: decimalToNumber(row.amount),
    sequence: row.sequence,
    status: row.status,
  }));
}

/**
 * The card-dues planner and the payments calendar both read these rows for the
 * same month: `cache` shares them within one RSC render and `requestMemo` within
 * one GET route request. Keys are primitives because `cache` compares by reference.
 */
const listInstallmentPlanPaymentsForPlannerMonthCached = cache(
  (userId: number | null, houseId: number | null, year: number, month: number) =>
    requestMemo(ownerMonthKey('planner-installment-plans', userId, houseId, year, month), () =>
      listInstallmentPlanPaymentsForPlannerMonthImpl(
        userId != null
          ? { user_id: userId, house_id: null }
          : { user_id: null, house_id: houseId as number },
        year,
        month,
      ),
    ),
);

export function listInstallmentPlanPaymentsForPlannerMonth(
  ownerFilter: OwnerFilter,
  year: number,
  month: number,
): Promise<PlannerInstallmentPlanPaymentItem[]> {
  return listInstallmentPlanPaymentsForPlannerMonthCached(
    ownerFilter.user_id ?? null,
    ownerFilter.house_id ?? null,
    year,
    month,
  );
}

export async function listActiveInstallmentPlansForOwner(
  ownerFilter: OwnerFilter,
): Promise<
  Array<{
    plan: CreditCardInstallmentPlanItem;
    walletName: string;
    walletId: number;
  }>
> {
  const rows = await prisma.creditCardInstallmentPlan.findMany({
    where: {
      ...ownerFilter,
      status: 'ACTIVE',
      credit_card_wallet: {
        active: true,
        type: { in: creditCardWalletTypes },
      },
    },
    include: {
      ...planInclude,
      credit_card_wallet: { select: { id: true, name: true } },
    },
    orderBy: [{ created_at: 'asc' }],
  });

  return rows.map((row) => ({
    plan: mapPlan(row),
    walletName: row.credit_card_wallet.name,
    walletId: row.credit_card_wallet.id,
  }));
}

import { cache } from 'react';
import { ownerMonthKey, requestMemo } from '@/lib/server/request-memo';
import prisma from '@/lib/prisma';
import { PaymentMethodType, type Prisma } from '@/generated/prisma/client';
import type { OwnerFilter } from '@/lib/server/get-owner-context';
import type {
  CreateLoanInput,
  UpdateLoanInput,
  UpdateLoanPaymentInput,
  BatchUpdateLoanPaymentsInput,
} from '@/schemas/loan.schema';
import { resolveLenderForLoanInput } from '@/lib/finance/lender-resolve';
import {
  calculateLoanProgress,
  deriveLoanStatusFromPayments,
  formatDateYmd,
  formatLoanDueYmd,
  generateLoanPaymentSchedule,
  getLoanEndDate,
  loanDueDateForStorage,
  parseYmdAsUtcDate,
} from '@/lib/finance/loan-schedule';
import { partitionScheduledInstallments } from '@/lib/finance/loan-installment-cues';
import { todayCalendarDate, parseDateOnly } from '@/lib/calendar-dates';
import { groupDuePaymentsByLender } from '@/lib/finance/lender-payment-window';
import {
  applyWalletAmountDelta,
  getPaidExpenseWalletDelta,
  isFundingWalletType,
} from '@/lib/finance/wallet-accounting';
import { createExpenseInTransaction } from '@/lib/finance/expense.service';
import { resolvePaymentCategoryId } from '@/lib/finance/payment-category';
import { resolveOrCreateFortnight } from '@/lib/fortnights';
import {
  getCalendarFortnightRefForYmd,
  getDaysInCalendarMonth,
  getFortnightYmdBounds,
  ymdFallsInFortnight,
} from '@/lib/fortnight-calendar';
import type {
  LoanDuePaymentItem,
  LoanListItem,
  LoanPaymentActionValue,
  LoanPaymentFrequencyValue,
  LoanPaymentListItem,
  LoanStatusValue,
  PlannerLoanPaymentsResponse,
} from '@/types/loans';
import { DomainError } from '@/lib/finance/domain-error';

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

function ownerData(ownerType: 'user' | 'house', ownerId: number) {
  return ownerType === 'user'
    ? { user_id: ownerId, house_id: null }
    : { user_id: null, house_id: ownerId };
}

function ownerFromFilter(ownerFilter: OwnerFilter): {
  ownerType: 'user' | 'house';
  ownerId: number;
} {
  return ownerFilter.user_id != null
    ? { ownerType: 'user', ownerId: ownerFilter.user_id }
    : { ownerType: 'house', ownerId: ownerFilter.house_id };
}

async function assertOwnedWallet(
  walletId: number | null | undefined,
  ownerFilter: OwnerFilter,
) {
  if (!walletId) return;
  const wallet = await prisma.wallet.findFirst({
    where: { id: walletId, ...ownerFilter },
    select: { id: true },
  });
  if (!wallet) {
    throw new DomainError('VALIDATION', 'La billetera seleccionada no pertenece a este contexto');
  }
}

async function assertOwnedFundingWallet(
  walletId: number | null | undefined,
  ownerFilter: OwnerFilter,
) {
  if (!walletId) return;
  const wallet = await prisma.wallet.findFirst({
    where: { id: walletId, ...ownerFilter },
    select: { id: true, type: true },
  });
  if (!wallet) {
    throw new DomainError('VALIDATION', 'La billetera de pago no pertenece a este contexto');
  }
  if (wallet.type !== 'CASH' && wallet.type !== 'DEBIT_CARD') {
    throw new DomainError('VALIDATION', 'El préstamo debe pagarse desde efectivo o débito');
  }
}

async function assertOwnedIncomeTemplate(
  incomeTemplateId: number | null | undefined,
  ownerFilter: OwnerFilter,
) {
  if (!incomeTemplateId) return;
  const template = await prisma.incomeTemplate.findFirst({
    where: { id: incomeTemplateId, ...ownerFilter },
    select: { id: true },
  });
  if (!template) {
    throw new DomainError('VALIDATION', 'El ingreso programado seleccionado no pertenece a este contexto');
  }
}

function mapPayment(
  payment: {
    id: number;
    loan_id: number;
    sequence: number;
    due_date: Date;
    amount: unknown;
    status: string;
    paid_at: Date | null;
    source_wallet_id: number | null;
    source_wallet?: { name: string } | null;
    linked_expense?: { id: number } | null;
    lender_payment_id?: number | null;
    note: string | null;
  },
): LoanPaymentListItem {
  return {
    id: payment.id,
    loanId: payment.loan_id,
    sequence: payment.sequence,
    dueDate: formatLoanDueYmd(payment.due_date),
    amount: decimalToNumber(payment.amount),
    status: payment.status as LoanPaymentListItem['status'],
    paidAt: payment.paid_at ? formatDateYmd(payment.paid_at) : null,
    sourceWalletId: payment.source_wallet_id,
    sourceWalletName: payment.source_wallet?.name ?? null,
    linkedExpenseId: payment.linked_expense?.id ?? null,
    lenderPaymentId: payment.lender_payment_id ?? null,
    note: payment.note,
  };
}

function mapLoan(
  loan: {
    id: number;
    name: string;
    lender: string;
    lender_id?: number | null;
    type: string;
    status: string;
    principal_amount: unknown;
    payment_amount: unknown;
    payment_count: number;
    frequency: string;
    start_date: Date;
    payment_source: string;
    source_wallet_id: number | null;
    source_wallet?: { name: string } | null;
    linked_wallet_id: number | null;
    linked_wallet?: { name: string } | null;
    income_template_id: number | null;
    income_template?: { name: string } | null;
    notes: string | null;
    payments: Array<Parameters<typeof mapPayment>[0]>;
  },
): LoanListItem {
  const payments = loan.payments.map(mapPayment);
  const progress = calculateLoanProgress({
    principalAmount: decimalToNumber(loan.principal_amount),
    payments,
  });
  const { overdue, upcoming } = partitionScheduledInstallments(
    payments,
    todayCalendarDate(),
  );
  const overduePayment = overdue[0] ?? null;
  const nextPayment = upcoming[0] ?? null;

  return {
    id: loan.id,
    name: loan.name,
    lender: loan.lender,
    lenderId: loan.lender_id ?? null,
    type: loan.type as LoanListItem['type'],
    status: loan.status as LoanListItem['status'],
    principalAmount: decimalToNumber(loan.principal_amount),
    paymentAmount: decimalToNumber(loan.payment_amount),
    paymentCount: loan.payment_count,
    frequency: loan.frequency as LoanListItem['frequency'],
    startDate: formatDateYmd(loan.start_date),
    paymentSource: loan.payment_source as LoanListItem['paymentSource'],
    sourceWalletId: loan.source_wallet_id,
    sourceWalletName: loan.source_wallet?.name ?? null,
    linkedWalletId: loan.linked_wallet_id,
    linkedWalletName: loan.linked_wallet?.name ?? null,
    incomeTemplateId: loan.income_template_id,
    incomeTemplateName: loan.income_template?.name ?? null,
    notes: loan.notes,
    ...progress,
    overduePayment,
    nextPayment,
    payments,
  };
}

const loanInclude = {
  source_wallet: { select: { name: true } },
  linked_wallet: { select: { name: true } },
  income_template: { select: { name: true } },
  payments: {
    include: {
      source_wallet: { select: { name: true } },
      linked_expense: { select: { id: true } },
    },
    orderBy: { sequence: 'asc' as const },
  },
};

const ensureLoanPaymentCategory = (
  tx: Prisma.TransactionClient,
  ownerFilter: OwnerFilter,
) => resolvePaymentCategoryId(tx, ownerFilter, 'LOAN');

async function reverseAndDeleteLoanPaymentExpense(
  tx: Prisma.TransactionClient,
  expense: {
    id: number;
    wallet_id: number | null;
    amount: unknown;
    is_paid: boolean;
    wallet: { type: PaymentMethodType } | null;
  },
): Promise<boolean> {
  let reversedWalletMovement = false;

  if (expense.is_paid && expense.wallet_id != null && expense.wallet != null) {
    await applyWalletAmountDelta(
      tx,
      expense.wallet_id,
      -getPaidExpenseWalletDelta(expense.wallet.type, Number(expense.amount)),
    );
    reversedWalletMovement = true;
  }

  await tx.expense.delete({ where: { id: expense.id } });
  return reversedWalletMovement;
}

async function createLinkedLoanPaymentExpense(input: {
  tx: Prisma.TransactionClient;
  ownerFilter: OwnerFilter;
  paymentId: number;
  paidAt: Date;
  amount: number;
  sourceWalletId: number;
  loanName: string;
  lender: string;
}) {
  const { ownerType, ownerId } = ownerFromFilter(input.ownerFilter);
  const paidYmd = formatDateYmd(input.paidAt);
  const { year, month, period } = getCalendarFortnightRefForYmd(paidYmd);
  const fortnight = await resolveOrCreateFortnight({
    ownerType,
    ownerId,
    year,
    month,
    period,
    tx: input.tx,
  });
  const categoryId = await ensureLoanPaymentCategory(input.tx, input.ownerFilter);

  return createExpenseInTransaction(input.tx, {
    fortnightId: fortnight.id,
    categoryId,
    description: `Pago préstamo: ${input.loanName} (${input.lender})`,
    amount: input.amount,
    isPaid: true,
    paymentDate: formatDateYmd(input.paidAt),
    walletId: input.sourceWalletId,
    loanPaymentId: input.paymentId,
  });
}

function normalizeLoanPaymentAction(
  input: UpdateLoanPaymentInput,
): LoanPaymentActionValue {
  if (input.action) return input.action;

  if (input.status === 'PAID') return 'MARK_PAID';
  if (input.status === 'SKIPPED') return 'SKIP';
  if (input.status === 'CANCELLED') return 'CANCEL';
  return 'MARK_SCHEDULED';
}

function statusForLoanPaymentAction(action: LoanPaymentActionValue) {
  if (action === 'MARK_PAID' || action === 'MARK_PAID_EXTERNAL') return 'PAID';
  if (action === 'SKIP') return 'SKIPPED';
  if (action === 'CANCEL') return 'CANCELLED';
  return 'SCHEDULED';
}

function assertLoanStatusTransition(
  currentStatus: LoanStatusValue,
  nextStatus: LoanStatusValue,
) {
  if (currentStatus === nextStatus) return;

  if (nextStatus === 'PAUSED' && currentStatus !== 'ACTIVE') {
    throw new DomainError('VALIDATION', 'Solo los préstamos activos se pueden pausar');
  }
  if (nextStatus === 'ACTIVE' && currentStatus !== 'PAUSED') {
    throw new DomainError('VALIDATION', 'Solo los préstamos pausados se pueden reanudar');
  }
  if (
    nextStatus === 'CANCELLED' &&
    currentStatus !== 'ACTIVE' &&
    currentStatus !== 'PAUSED'
  ) {
    throw new DomainError('VALIDATION', 'Solo los préstamos activos o pausados se pueden cancelar');
  }
  if (currentStatus === 'CANCELLED') {
    throw new DomainError('VALIDATION', 'Los préstamos cancelados no se pueden reactivar');
  }
  if (currentStatus === 'PAID_OFF') {
    throw new DomainError('VALIDATION', 'Los préstamos pagados permanecen en historial');
  }
}

export async function listLoansByOwner(
  ownerFilter: OwnerFilter,
): Promise<LoanListItem[]> {
  const loans = await prisma.loan.findMany({
    where: ownerFilter,
    include: loanInclude,
    orderBy: [{ status: 'asc' }, { created_at: 'desc' }],
  });
  return loans.map(mapLoan);
}

export async function createLoanForOwner(
  ownerType: 'user' | 'house',
  ownerId: number,
  ownerFilter: OwnerFilter,
  input: CreateLoanInput,
): Promise<LoanListItem> {
  await Promise.all([
    assertOwnedFundingWallet(input.sourceWalletId, ownerFilter),
    assertOwnedWallet(input.linkedWalletId, ownerFilter),
    assertOwnedIncomeTemplate(input.incomeTemplateId, ownerFilter),
  ]);

  const lender = await resolveLenderForLoanInput(
    ownerType,
    ownerId,
    ownerFilter,
    input,
  );

  const startDate = parseYmdAsUtcDate(input.startDate);
  const schedule = generateLoanPaymentSchedule({
    startDate,
    paymentAmount: input.paymentAmount,
    paymentCount: input.paymentCount,
    frequency: input.frequency,
  });

  const loan = await prisma.loan.create({
    data: {
      ...ownerData(ownerType, ownerId),
      name: input.name,
      lender: lender.name,
      lender_id: lender.id,
      type: input.type,
      principal_amount: input.principalAmount.toString(),
      payment_amount: input.paymentAmount.toString(),
      payment_count: input.paymentCount,
      frequency: input.frequency,
      start_date: startDate,
      payment_source: input.paymentSource,
      source_wallet_id:
        input.paymentSource === 'WALLET' ? input.sourceWalletId : null,
      linked_wallet_id: input.linkedWalletId ?? null,
      income_template_id:
        input.paymentSource === 'PAYROLL_DEDUCTION'
          ? (input.incomeTemplateId ?? null)
          : null,
      notes: input.notes?.trim() || null,
      payments: {
        create: schedule.map((payment) => ({
          sequence: payment.sequence,
          due_date: loanDueDateForStorage(payment.dueDate),
          amount: payment.amount.toString(),
          source_wallet_id:
            input.paymentSource === 'WALLET' ? input.sourceWalletId : null,
        })),
      },
    },
    include: loanInclude,
  });

  return mapLoan(loan);
}

export async function updateLoanForOwner(
  loanId: number,
  ownerFilter: OwnerFilter,
  input: UpdateLoanInput,
): Promise<LoanListItem> {
  const existing = await prisma.loan.findFirst({
    where: { id: loanId, ...ownerFilter },
    select: {
      id: true,
      status: true,
      payment_source: true,
    },
  });
  if (!existing) {
    throw new DomainError('NOT_FOUND', 'Préstamo no encontrado');
  }

  await Promise.all([
    assertOwnedWallet(input.linkedWalletId, ownerFilter),
    assertOwnedIncomeTemplate(input.incomeTemplateId, ownerFilter),
  ]);

  if (
    existing.payment_source !== 'PAYROLL_DEDUCTION' &&
    input.incomeTemplateId != null
  ) {
    throw new DomainError('VALIDATION', 'El ingreso programado solo aplica a préstamos de nómina');
  }

  const data: Prisma.LoanUncheckedUpdateInput = {};
  if (input.name !== undefined) data.name = input.name;
  // Corrects how much was lent; installments stay as they are.
  if (input.principalAmount !== undefined) {
    data.principal_amount = input.principalAmount.toString();
  }
  if (input.lender !== undefined || input.lenderId !== undefined) {
    const owner = ownerFromFilter(ownerFilter);
    const lender = await resolveLenderForLoanInput(
      owner.ownerType,
      owner.ownerId,
      ownerFilter,
      {
        lender: input.lender,
        lenderId: input.lenderId,
      },
    );
    data.lender = lender.name;
    data.lender_id = lender.id;
  }
  if (input.linkedWalletId !== undefined) {
    data.linked_wallet_id = input.linkedWalletId;
  }
  if (input.incomeTemplateId !== undefined) {
    data.income_template_id =
      existing.payment_source === 'PAYROLL_DEDUCTION'
        ? input.incomeTemplateId
        : null;
  }
  if (input.notes !== undefined) data.notes = input.notes?.trim() || null;
  if (input.status !== undefined) {
    assertLoanStatusTransition(
      existing.status as LoanStatusValue,
      input.status as LoanStatusValue,
    );
    data.status = input.status;
  }

  const loan = await prisma.loan.update({
    where: { id: loanId },
    data,
    include: loanInclude,
  });

  return mapLoan(loan);
}

export type DeleteLoanResult = {
  loanId: number;
  deletedPayments: number;
  deletedGeneratedExpenses: number;
  reversedWalletMovements: number;
};

export async function deleteLoanForOwner(
  loanId: number,
  ownerFilter: OwnerFilter,
): Promise<DeleteLoanResult> {
  return prisma.$transaction(async (tx) => {
    const loan = await tx.loan.findFirst({
      where: { id: loanId, ...ownerFilter },
      select: {
        id: true,
        payment_source: true,
        payments: {
          select: {
            id: true,
            status: true,
            amount: true,
            source_wallet_id: true,
            lender_payment_id: true,
            linked_expense: {
              select: {
                id: true,
                wallet_id: true,
                amount: true,
                is_paid: true,
                wallet: { select: { type: true } },
              },
            },
          },
        },
      },
    });

    if (!loan) {
      throw new DomainError('NOT_FOUND', 'Préstamo no encontrado');
    }

    let deletedGeneratedExpenses = 0;
    let reversedWalletMovements = 0;

    for (const payment of loan.payments) {
      if (payment.linked_expense) {
        const reversed = await reverseAndDeleteLoanPaymentExpense(
          tx,
          payment.linked_expense,
        );
        deletedGeneratedExpenses += 1;
        if (reversed) reversedWalletMovements += 1;
        continue;
      }

      if (
        payment.status === 'PAID' &&
        loan.payment_source === 'WALLET' &&
        payment.source_wallet_id != null &&
        payment.lender_payment_id == null
      ) {
        await tx.wallet.update({
          where: { id: payment.source_wallet_id },
          data: { amount: { increment: decimalToNumber(payment.amount) } },
        });
        reversedWalletMovements += 1;
      }
    }

    await tx.loan.delete({ where: { id: loan.id } });

    return {
      loanId: loan.id,
      deletedPayments: loan.payments.length,
      deletedGeneratedExpenses,
      reversedWalletMovements,
    };
  });
}

const loanPaymentUpdateInclude = {
  linked_expense: {
    select: {
      id: true,
      wallet_id: true,
      amount: true,
      is_paid: true,
      wallet: { select: { type: true } },
    },
  },
  loan: {
    select: {
      id: true,
      name: true,
      lender: true,
      payment_source: true,
    },
  },
} as const;

type LoanPaymentUpdateRow = {
  id: number;
  loan_id: number;
  sequence: number;
  due_date: Date;
  amount: unknown;
  status: string;
  paid_at: Date | null;
  source_wallet_id: number | null;
  lender_payment_id?: number | null;
  note: string | null;
  linked_expense: {
    id: number;
    wallet_id: number | null;
    amount: unknown;
    is_paid: boolean;
    wallet: { type: PaymentMethodType } | null;
  } | null;
  loan: {
    id: number;
    name: string;
    lender: string;
    payment_source: string;
  };
};

async function applyLoanPaymentUpdateInTransaction(
  tx: Prisma.TransactionClient,
  existing: LoanPaymentUpdateRow,
  ownerFilter: OwnerFilter,
  action: LoanPaymentActionValue,
  input: {
    paidAt?: string | null;
    sourceWalletId?: number | null;
    note?: string | null;
  },
): Promise<LoanPaymentListItem> {
  // Its money lives in the lender payment: changing one installment alone
  // would refund the wallet while the shared expense stays.
  if (existing.lender_payment_id != null) {
    throw new DomainError(
      'VALIDATION',
      `Esta cuota es parte de un pago a ${existing.loan.lender}. Deshaz ese pago completo desde Préstamos.`,
    );
  }

  const isExternalPaid = action === 'MARK_PAID_EXTERNAL';
  const willDebitWallet = action === 'MARK_PAID';
  const walletIdForAction =
    isExternalPaid ? undefined : input.sourceWalletId;
  const defaultSourceWalletId =
    existing.loan.payment_source === 'WALLET'
      ? existing.source_wallet_id
      : null;
  const nextSourceWalletId = isExternalPaid
    ? null
    : (walletIdForAction ?? defaultSourceWalletId);
  const amount = decimalToNumber(existing.amount);
  const wasPaid = existing.status === 'PAID';
  const willBePaid = willDebitWallet || isExternalPaid;
  const paidAt =
    willBePaid
      ? parseYmdAsUtcDate(input.paidAt ?? todayCalendarDate())
      : null;

  if (wasPaid && existing.linked_expense) {
    await reverseAndDeleteLoanPaymentExpense(tx, existing.linked_expense);
  } else if (wasPaid && existing.source_wallet_id) {
    await tx.wallet.update({
      where: { id: existing.source_wallet_id },
      data: { amount: { increment: amount } },
    });
  }

  if (willDebitWallet && !nextSourceWalletId) {
    throw new DomainError('VALIDATION', 'Selecciona la billetera que paga el préstamo');
  }

  if (willDebitWallet && nextSourceWalletId) {
    const sourceWallet = await tx.wallet.findFirst({
      where: { id: nextSourceWalletId, ...ownerFilter },
      select: { id: true, amount: true, type: true },
    });
    if (!sourceWallet) {
      throw new DomainError('NOT_FOUND', 'Billetera de origen no encontrada');
    }
    if (!isFundingWalletType(sourceWallet.type)) {
      throw new DomainError('VALIDATION', 'El préstamo debe pagarse desde efectivo o débito');
    }
    if (decimalToNumber(sourceWallet.amount) < amount) {
      throw new DomainError('VALIDATION', 'Saldo insuficiente en la billetera de origen');
    }
  }

  const shouldPersistSourceWallet =
    !isExternalPaid &&
    (existing.loan.payment_source === 'WALLET' ||
      (willDebitWallet && nextSourceWalletId != null));

  const payment = await tx.loanPayment.update({
    where: { id: existing.id },
    data: {
      status: statusForLoanPaymentAction(action),
      paid_at: paidAt,
      source_wallet_id: shouldPersistSourceWallet ? nextSourceWalletId : null,
      note: input.note === undefined ? existing.note : input.note,
    },
    include: {
      source_wallet: { select: { name: true } },
      linked_expense: { select: { id: true } },
    },
  });

  let linkedExpense: { id: number } | null = null;
  if (willDebitWallet && paidAt != null && nextSourceWalletId) {
    linkedExpense = await createLinkedLoanPaymentExpense({
      tx,
      ownerFilter,
      paymentId: existing.id,
      paidAt,
      amount,
      sourceWalletId: nextSourceWalletId,
      loanName: existing.loan.name,
      lender: existing.loan.lender,
    });
  }

  const paymentStatuses = await tx.loanPayment.findMany({
    where: { loan_id: existing.loan.id },
    select: { status: true },
  });
  await tx.loan.update({
    where: { id: existing.loan.id },
    data: {
      status: deriveLoanStatusFromPayments(
        paymentStatuses.map((row) => ({
          status: row.status as LoanPaymentListItem['status'],
        })),
      ),
    },
  });

  return mapPayment({
    ...payment,
    loan_id: existing.loan_id,
    sequence: existing.sequence,
    due_date: existing.due_date,
    amount: existing.amount,
    linked_expense: linkedExpense ?? payment.linked_expense,
  });
}

export async function updateLoanPaymentForOwner(
  paymentId: number,
  ownerFilter: OwnerFilter,
  input: UpdateLoanPaymentInput,
): Promise<LoanPaymentListItem> {
  const action = normalizeLoanPaymentAction(input);
  const walletIdForAction =
    action === 'MARK_PAID_EXTERNAL' ? undefined : input.sourceWalletId;
  await assertOwnedFundingWallet(walletIdForAction, ownerFilter);

  return prisma.$transaction(async (tx) => {
    const existing = await tx.loanPayment.findFirst({
      where: { id: paymentId, loan: ownerFilter },
      include: loanPaymentUpdateInclude,
    });
    if (!existing) {
      throw new DomainError('NOT_FOUND', 'Pago de préstamo no encontrado');
    }

    return applyLoanPaymentUpdateInTransaction(tx, existing, ownerFilter, action, {
      paidAt: input.paidAt,
      sourceWalletId: walletIdForAction,
      note: input.note,
    });
  });
}

export async function batchUpdateLoanPaymentsForOwner(
  ownerFilter: OwnerFilter,
  input: BatchUpdateLoanPaymentsInput,
): Promise<LoanPaymentListItem[]> {
  const uniqueIds = [...new Set(input.paymentIds)];
  if (uniqueIds.length === 0) {
    throw new DomainError('VALIDATION', 'Selecciona al menos un pago del mes');
  }

  const action = input.action;
  const isExternalPaid = action === 'MARK_PAID_EXTERNAL';
  const walletIdForAction = isExternalPaid ? undefined : input.sourceWalletId;
  await assertOwnedFundingWallet(walletIdForAction, ownerFilter);

  const payments = await prisma.loanPayment.findMany({
    where: { id: { in: uniqueIds }, loan: ownerFilter },
    include: loanPaymentUpdateInclude,
  });

  if (payments.length !== uniqueIds.length) {
    throw new DomainError('VALIDATION', 'Uno o más pagos no pertenecen a este contexto');
  }

  const notScheduled = payments.filter((payment) => payment.status !== 'SCHEDULED');
  if (notScheduled.length > 0) {
    throw new DomainError('VALIDATION', 'Solo puedes pagar en lote cuotas pendientes');
  }

  if (action === 'MARK_PAID') {
    // With no wallet chosen, each installment leaves its own loan's wallet.
    const debitByWallet = new Map<number, number>();
    for (const payment of payments) {
      const defaultSourceWalletId =
        payment.loan.payment_source === 'WALLET'
          ? payment.source_wallet_id
          : null;
      const nextSourceWalletId = walletIdForAction ?? defaultSourceWalletId;
      if (payment.loan.payment_source === 'WALLET' && !nextSourceWalletId) {
        throw new DomainError('VALIDATION', 'Selecciona la billetera que paga el lote');
      }
      if (nextSourceWalletId) {
        debitByWallet.set(
          nextSourceWalletId,
          (debitByWallet.get(nextSourceWalletId) ?? 0) + decimalToNumber(payment.amount),
        );
      }
    }

    for (const [walletId, debit] of debitByWallet) {
      const sourceWallet = await prisma.wallet.findFirst({
        where: { id: walletId, ...ownerFilter },
        select: { id: true, name: true, amount: true, type: true },
      });
      if (!sourceWallet) {
        throw new DomainError('NOT_FOUND', 'Billetera de origen no encontrada');
      }
      if (!isFundingWalletType(sourceWallet.type)) {
        throw new DomainError('VALIDATION', 'El préstamo debe pagarse desde efectivo o débito');
      }
      if (decimalToNumber(sourceWallet.amount) + 0.001 < debit) {
        throw new DomainError('VALIDATION', 'Saldo insuficiente en la billetera de origen');
      }
    }
  }

  return prisma.$transaction(async (tx) => {
    const results: LoanPaymentListItem[] = [];
    for (const payment of payments) {
      const updated = await applyLoanPaymentUpdateInTransaction(
        tx,
        payment,
        ownerFilter,
        action,
        {
          paidAt: input.paidAt,
          sourceWalletId: walletIdForAction,
          note: input.note,
        },
      );
      results.push(updated);
    }
    return results;
  });
}

/** YYYY-MM-DD of a loan's last installment, from its schedule inputs. */
function loanEndYmd(loan: {
  start_date: Date;
  payment_count: number;
  frequency: string;
}): string | null {
  const end = getLoanEndDate(
    loan.start_date,
    loan.payment_count,
    loan.frequency as LoanPaymentFrequencyValue,
  );
  return end ? formatDateYmd(end) : null;
}

/** The quincena that contains today, in Mexico City. */
const currentFortnight = () => {
  const ref = getCalendarFortnightRefForYmd(todayCalendarDate());
  return { ...ref, ...getFortnightYmdBounds(ref.year, ref.month, ref.period) };
};

/**
 * A late cuota is money that still has to leave, so it waits in today's quincena
 * (as in Préstamos), not in the closed one it was due in. A payroll cuota stays
 * on its day: the employer took it from that pay.
 */
const isCarriedLoanPayment = (
  payment: { status: string; paymentSource: string; dueDate: string },
  currentStartYmd: string,
) =>
  payment.status === 'SCHEDULED' &&
  payment.paymentSource === 'WALLET' &&
  payment.dueDate < currentStartYmd;

async function queryPlannerLoanPayments(
  ownerFilter: OwnerFilter,
  where: Prisma.LoanPaymentWhereInput,
): Promise<LoanDuePaymentItem[]> {
  const payments = await prisma.loanPayment.findMany({
    where: {
      ...where,
      loan: { ...ownerFilter, status: { in: ['ACTIVE', 'PAID_OFF'] } },
      // Closed by Liquidar: nothing left to plan or show for them.
      NOT: { status: 'CANCELLED', lender_payment_id: { not: null } },
    },
    include: {
      source_wallet: { select: { name: true } },
      linked_expense: { select: { id: true } },
      loan: {
        include: {
          source_wallet: { select: { name: true } },
          linked_wallet: { select: { name: true } },
          income_template: { select: { name: true } },
          lender_entity: { select: { provider_icon_key: true } },
        },
      },
    },
    orderBy: [{ due_date: 'asc' }, { sequence: 'asc' }],
  });

  return payments.map((payment) => ({
    ...mapPayment(payment),
    sourceWalletId:
      payment.source_wallet_id ?? payment.loan.source_wallet_id,
    sourceWalletName:
      payment.source_wallet?.name ?? payment.loan.source_wallet?.name ?? null,
    loanName: payment.loan.name,
    lender: payment.loan.lender,
    lenderId: payment.loan.lender_id ?? null,
    lenderProviderIconKey:
      payment.loan.lender_entity?.provider_icon_key ?? null,
    loanType: payment.loan.type as LoanDuePaymentItem['loanType'],
    paymentSource:
      payment.loan.payment_source as LoanDuePaymentItem['paymentSource'],
    linkedWalletId: payment.loan.linked_wallet_id,
    linkedWalletName: payment.loan.linked_wallet?.name ?? null,
    incomeTemplateName: payment.loan.income_template?.name ?? null,
    paymentCount: payment.loan.payment_count,
    loanEndDate: loanEndYmd(payment.loan),
  }));
}

/** Loan payments of a planner month by the day they are due, late or not. */
export async function listLoanPaymentsDueInPlannerMonth(
  ownerFilter: OwnerFilter,
  year: number,
  month: number,
): Promise<PlannerLoanPaymentsResponse> {
  const mapped = await queryPlannerLoanPayments(ownerFilter, {
    due_date: {
      gte: parseDateOnly(getFortnightYmdBounds(year, month, 'FIRST').startYmd),
      lte: parseDateOnly(getFortnightYmdBounds(year, month, 'SECOND').endYmd),
    },
  });

  return {
    first: mapped.filter((payment) =>
      ymdFallsInFortnight(payment.dueDate, year, month, 'FIRST'),
    ),
    second: mapped.filter((payment) =>
      ymdFallsInFortnight(payment.dueDate, year, month, 'SECOND'),
    ),
  };
}

/** Loan payments due on a day of this civil month, its last day included. */
export function listLoanPaymentsDueInMonth(
  ownerFilter: OwnerFilter,
  year: number,
  month: number,
): Promise<LoanDuePaymentItem[]> {
  const monthKey = `${year}-${String(month).padStart(2, '0')}`;
  return queryPlannerLoanPayments(ownerFilter, {
    due_date: {
      gte: parseDateOnly(`${monthKey}-01`),
      lte: parseDateOnly(`${monthKey}-${getDaysInCalendarMonth(year, month)}`),
    },
  });
}

async function listLoanPaymentsForPlannerMonthImpl(
  ownerFilter: OwnerFilter,
  year: number,
  month: number,
): Promise<PlannerLoanPaymentsResponse> {
  const current = currentFortnight();
  const isCurrentMonth = current.year === year && current.month === month;
  const [due, late] = await Promise.all([
    listLoanPaymentsDueInPlannerMonth(ownerFilter, year, month),
    isCurrentMonth
      ? queryPlannerLoanPayments(ownerFilter, {
          status: 'SCHEDULED',
          due_date: { lt: parseDateOnly(current.startYmd) },
        })
      : [],
  ]);
  const carried = late.filter((payment) => isCarriedLoanPayment(payment, current.startYmd));
  const withCarried = (payments: LoanDuePaymentItem[], period: 'FIRST' | 'SECOND') => [
    ...(isCurrentMonth && current.period === period ? carried : []),
    ...payments.filter((payment) => !isCarriedLoanPayment(payment, current.startYmd)),
  ];

  return {
    first: withCarried(due.first, 'FIRST'),
    second: withCarried(due.second, 'SECOND'),
  };
}

/**
 * Request-scoped memo: the monthly panel calls this several times per render
 * (directly, via report summaries, and via planning transactions). `cache`
 * dedupes those calls within one RSC render and `requestMemo` within one GET
 * route request; both are passthroughs elsewhere (tests, scripts). Keys are
 * primitives because `cache` compares object arguments by reference.
 */
const listLoanPaymentsForPlannerMonthCached = cache(
  (
    userId: number | null,
    houseId: number | null,
    year: number,
    month: number,
  ) =>
    requestMemo(ownerMonthKey('planner-loans', userId, houseId, year, month), () =>
      listLoanPaymentsForPlannerMonthImpl(
        userId != null
          ? { user_id: userId, house_id: null }
          : // OwnerFilter guarantees house_id is set when user_id is null.
            { user_id: null, house_id: houseId as number },
        year,
        month,
      ),
    ),
);

export function listLoanPaymentsForPlannerMonth(
  ownerFilter: OwnerFilter,
  year: number,
  month: number,
): Promise<PlannerLoanPaymentsResponse> {
  return listLoanPaymentsForPlannerMonthCached(
    ownerFilter.user_id ?? null,
    ownerFilter.house_id ?? null,
    year,
    month,
  );
}

type PlannerLoanDueSum = {
  wallet: { total: number; count: number };
  payroll: { total: number; count: number };
};

const sumLoanDueItems = (payments: LoanDuePaymentItem[]): PlannerLoanDueSum => {
  const items = payments.filter((payment) => payment.status === 'SCHEDULED');
  const wallet = items.filter((payment) => payment.paymentSource === 'WALLET');
  const payroll = items.filter(
    (payment) => payment.paymentSource === 'PAYROLL_DEDUCTION',
  );

  return {
    wallet: {
      total: wallet.reduce((sum, payment) => sum + payment.amount, 0),
      count: groupDuePaymentsByLender(wallet).length,
    },
    payroll: {
      total: payroll.reduce((sum, payment) => sum + payment.amount, 0),
      count: groupDuePaymentsByLender(payroll).length,
    },
  };
};

/** Scheduled loan installments for planner totals (wallet → gasto; nómina → deducción). */
export async function sumPlannerLoanDueForFortnight(
  ownerFilter: OwnerFilter,
  year: number,
  month: number,
  period: 'FIRST' | 'SECOND',
): Promise<PlannerLoanDueSum> {
  const { first, second } = await listLoanPaymentsForPlannerMonth(
    ownerFilter,
    year,
    month,
  );
  return sumLoanDueItems(period === 'FIRST' ? first : second);
}

/** The month's two quincenas added up; a lender due in both counts twice, as in each quincena. */
export async function sumPlannerLoanDueForMonth(
  ownerFilter: OwnerFilter,
  year: number,
  month: number,
): Promise<PlannerLoanDueSum> {
  const planner = await listLoanPaymentsForPlannerMonth(ownerFilter, year, month);
  const first = sumLoanDueItems(planner.first);
  const second = sumLoanDueItems(planner.second);
  return {
    wallet: {
      total: first.wallet.total + second.wallet.total,
      count: first.wallet.count + second.wallet.count,
    },
    payroll: {
      total: first.payroll.total + second.payroll.total,
      count: first.payroll.count + second.payroll.count,
    },
  };
}

type PlanningFortnightLike = {
  id: number;
  start_date: Date;
  end_date: Date;
};

export type LoanPlanningPayment = {
  id: number;
  loanId: number;
  loanName: string;
  lender: string;
  lenderId: number | null;
  amount: number;
  dueDate: string;
  paidAt: string | null;
  status: LoanPaymentListItem['status'];
  paymentSource: LoanDuePaymentItem['paymentSource'];
  sourceWalletId: number | null;
  sourceWalletName: string | null;
  linkedExpenseId: number | null;
  lenderPaymentId: number | null;
};

export type LoanPlanningAggregate = {
  total: number;
  paidTotal: number;
  pendingTotal: number;
  count: number;
  pendingCount: number;
  payments: LoanPlanningPayment[];
  upcoming: LoanPlanningPayment[];
};

function containsDate(fortnights: PlanningFortnightLike[], value: Date) {
  const ymd = formatLoanDueYmd(value);
  return fortnights.some((fortnight) => {
    const start = formatDateYmd(fortnight.start_date);
    const end = formatDateYmd(fortnight.end_date);
    return ymd >= start && ymd <= end;
  });
}

export async function aggregateLoanPaymentsForFortnights(
  ownerFilter: OwnerFilter,
  fortnights: PlanningFortnightLike[],
): Promise<LoanPlanningAggregate> {
  if (fortnights.length === 0) {
    return {
      total: 0,
      paidTotal: 0,
      pendingTotal: 0,
      count: 0,
      pendingCount: 0,
      payments: [],
      upcoming: [],
    };
  }

  const from = new Date(
    Math.min(...fortnights.map((fortnight) => fortnight.start_date.getTime())),
  );
  const to = new Date(
    Math.max(...fortnights.map((fortnight) => fortnight.end_date.getTime())),
  );
  const current = currentFortnight();
  const includesToday = containsDate(fortnights, parseDateOnly(todayCalendarDate()));

  const rows = await prisma.loanPayment.findMany({
    where: {
      OR: [
        { due_date: { gte: from, lte: to }, status: { in: ['SCHEDULED', 'PAID'] } },
        ...(includesToday
          ? [{ due_date: { lt: parseDateOnly(current.startYmd) }, status: 'SCHEDULED' as const }]
          : []),
      ],
      loan: { ...ownerFilter, status: { in: ['ACTIVE', 'PAID_OFF'] } },
    },
    include: {
      source_wallet: { select: { name: true } },
      linked_expense: { select: { id: true } },
      loan: {
        select: {
          id: true,
          name: true,
          lender: true,
          lender_id: true,
          payment_source: true,
        },
      },
    },
    orderBy: [{ due_date: 'asc' }, { sequence: 'asc' }],
  });

  const payments = rows
    .filter((row) =>
      isCarriedLoanPayment(
        {
          status: row.status,
          paymentSource: row.loan.payment_source,
          dueDate: formatLoanDueYmd(row.due_date),
        },
        current.startYmd,
      )
        ? includesToday
        : containsDate(fortnights, row.due_date),
    )
    .map((row): LoanPlanningPayment => {
      const mapped = mapPayment(row);
      return {
        id: mapped.id,
        loanId: row.loan.id,
        loanName: row.loan.name,
        lender: row.loan.lender,
        lenderId: row.loan.lender_id ?? null,
        amount: mapped.amount,
        dueDate: mapped.dueDate,
        paidAt: mapped.paidAt,
        status: mapped.status,
        paymentSource: row.loan.payment_source as LoanDuePaymentItem['paymentSource'],
        sourceWalletId: mapped.sourceWalletId,
        sourceWalletName: mapped.sourceWalletName,
        linkedExpenseId: mapped.linkedExpenseId,
        lenderPaymentId: mapped.lenderPaymentId,
      };
    });

  const shouldAddToPlanningTotals = (payment: LoanPlanningPayment) =>
    payment.status === 'SCHEDULED' ||
    (payment.linkedExpenseId == null && payment.lenderPaymentId == null);

  const total = payments
    .filter(shouldAddToPlanningTotals)
    .reduce((sum, payment) => sum + payment.amount, 0);
  const paidTotal = payments
    .filter(
      (payment) =>
        payment.status === 'PAID' && shouldAddToPlanningTotals(payment),
    )
    .reduce((sum, payment) => sum + payment.amount, 0);
  const upcoming = payments.filter((payment) => payment.status === 'SCHEDULED');
  const pendingTotal = upcoming.reduce((sum, payment) => sum + payment.amount, 0);

  return {
    total,
    paidTotal,
    pendingTotal,
    count: payments.length,
    pendingCount: upcoming.length,
    payments,
    upcoming,
  };
}

export async function getLoanByIdForOwner(
  loanId: number,
  ownerFilter: OwnerFilter,
): Promise<LoanListItem> {
  const loan = await prisma.loan.findFirst({
    where: { id: loanId, ...ownerFilter },
    include: loanInclude,
  });
  if (!loan) {
    throw new DomainError('NOT_FOUND', 'Préstamo no encontrado');
  }
  return mapLoan(loan);
}

export type CreateLoanMcpInput = CreateLoanInput & {
  paidPaymentsCount?: number;
};

export async function createLoanForOwnerWithProgress(
  ownerType: 'user' | 'house',
  ownerId: number,
  ownerFilter: OwnerFilter,
  input: CreateLoanMcpInput,
): Promise<LoanListItem> {
  const loan = await createLoanForOwner(ownerType, ownerId, ownerFilter, input);
  const paidCount = input.paidPaymentsCount ?? 0;
  if (paidCount <= 0) {
    return loan;
  }

  const scheduled = (loan.payments ?? [])
    .filter((payment) => payment.status === 'SCHEDULED')
    .sort((a, b) => a.sequence - b.sequence)
    .slice(0, paidCount);

  for (const payment of scheduled) {
    await updateLoanPaymentForOwner(payment.id, ownerFilter, {
      action: 'MARK_PAID_EXTERNAL',
      paidAt: payment.dueDate,
      note: 'Cuota ya pagada fuera de MiCasa (MCP)',
    });
  }

  return getLoanByIdForOwner(loan.id, ownerFilter);
}

export type UpdateLoanScheduleInput = UpdateLoanInput & {
  paymentAmount?: number;
  paymentCount?: number;
  nextPaymentDate?: string;
};

export async function updateLoanScheduleForOwner(
  loanId: number,
  ownerFilter: OwnerFilter,
  input: UpdateLoanScheduleInput,
): Promise<LoanListItem> {
  const existing = await prisma.loan.findFirst({
    where: { id: loanId, ...ownerFilter },
    include: {
      payments: { orderBy: { sequence: 'asc' } },
    },
  });
  if (!existing) {
    throw new DomainError('NOT_FOUND', 'Préstamo no encontrado');
  }

  const needsScheduleChange =
    input.paymentAmount != null ||
    input.paymentCount != null ||
    input.nextPaymentDate != null;

  if (!needsScheduleChange) {
    return updateLoanForOwner(loanId, ownerFilter, input);
  }

  const paidOrClosed = existing.payments.filter(
    (payment) => payment.status === 'PAID' || payment.status === 'SKIPPED',
  );
  const paidCount = paidOrClosed.length;
  const paymentAmount =
    input.paymentAmount ?? decimalToNumber(existing.payment_amount);
  const paymentCount = input.paymentCount ?? existing.payment_count;

  // Validate the schedule before committing metadata, so a rejected update saves nothing.
  if (paymentCount < paidCount) {
    throw new DomainError('VALIDATION', `El total de cuotas (${paymentCount}) no puede ser menor a las ya pagadas (${paidCount})`);
  }

  await updateLoanForOwner(loanId, ownerFilter, input);

  // due_date is @db.Date (00:00 UTC); re-anchor it as a calendar date so the
  // Mexico City formatting in generateLoanPaymentSchedule keeps the same day.
  const nextScheduledDue = existing.payments.find(
    (p) => p.status === 'SCHEDULED',
  )?.due_date;
  const startDate = input.nextPaymentDate
    ? parseYmdAsUtcDate(input.nextPaymentDate)
    : nextScheduledDue
      ? parseYmdAsUtcDate(formatLoanDueYmd(nextScheduledDue))
      : existing.start_date;

  const remainingCount = paymentCount - paidCount;
  const newSchedule = generateLoanPaymentSchedule({
    startDate,
    paymentAmount,
    paymentCount: remainingCount,
    frequency: existing.frequency as CreateLoanInput['frequency'],
  });

  await prisma.$transaction(async (tx) => {
    await tx.loanPayment.deleteMany({
      where: { loan_id: loanId, status: 'SCHEDULED' },
    });

    await tx.loan.update({
      where: { id: loanId },
      data: {
        payment_amount: paymentAmount.toString(),
        payment_count: paymentCount,
        ...(input.nextPaymentDate
          ? { start_date: parseYmdAsUtcDate(input.nextPaymentDate) }
          : {}),
      },
    });

    if (newSchedule.length > 0) {
      await tx.loanPayment.createMany({
        data: newSchedule.map((payment, index) => ({
          loan_id: loanId,
          sequence: paidCount + index + 1,
          due_date: loanDueDateForStorage(payment.dueDate),
          amount: payment.amount.toString(),
          source_wallet_id:
            existing.payment_source === 'WALLET'
              ? existing.source_wallet_id
              : null,
        })),
      });
    }
  });

  return getLoanByIdForOwner(loanId, ownerFilter);
}

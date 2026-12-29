import {
  coerceToCalendarDayStart,
  formatCalendarDate,
  isValidCalendarDateString,
  startOfCalendarDay,
  todayCalendarDate,
} from '@/lib/calendar-dates';
import prisma from '@/lib/prisma';
import { PaymentMethodType, Prisma } from '@/generated/prisma/client';
import {
  applyWalletAmountDelta,
  assertPaidChargeAllowedForWallet,
  getEffectiveCreditLimit,
  getPaidExpenseWalletDelta,
  isCreditWalletType,
  isFundingWalletType,
  isSpendableCashWalletType,
} from '@/lib/finance/wallet-accounting';
import { resolveTemplateDueDay } from '@/lib/finance/expense-template-due';
import { expenseEffectiveDate } from '@/lib/finance/expense-effective-date';
import type { OwnerFilter } from '@/lib/server/get-owner-context';
import { DomainError } from '@/lib/finance/domain-error';

type ExpenseTransactionClient = Parameters<
  Parameters<typeof prisma.$transaction>[0]
>[0];

export const TRANSFER_EXPENSE_LOCKED_MESSAGE =
  'Este gasto viene de una transferencia a la casa. No se puede modificar ni eliminar por separado: corrige o deshaz la transferencia completa.';

export const LOAN_PAYMENT_EXPENSE_LOCKED_MESSAGE =
  'Este gasto viene del pago de un préstamo. No se puede modificar ni eliminar por separado: cambia o revierte el pago desde el préstamo.';

const CARD_PAYMENT_EXPENSE_LOCKED_MESSAGE =
  'No se puede modificar un gasto generado por un pago de tarjeta; revierte el pago desde la tarjeta';

async function assertNotCardPaymentGeneratedExpense(
  tx: ExpenseTransactionClient,
  expenseId: number,
) {
  const linkedPayment = await tx.creditCardPayment.findFirst({
    where: {
      OR: [
        { expense_id: expenseId },
        { bank_charge_expense_id: expenseId },
      ],
    },
    select: { id: true },
  });
  if (linkedPayment != null) {
    throw new DomainError('EXPENSE_CARD_PAYMENT_LOCKED', CARD_PAYMENT_EXPENSE_LOCKED_MESSAGE);
  }
}

type ExpenseTransactionDtoSource = {
  id: number;
  description: string;
  amount: unknown;
  is_paid: boolean;
  payment_date: Date | string | null;
  created_at: Date | string;
  category?: { name: string | null; icon?: string | null } | null;
  wallet?: { name: string | null } | null;
};

export type CreateExpenseInput = {
  fortnightId: number;
  /** Null omits categoría (MCP / gastos rápidos sin catálogo). */
  categoryId: number | null;
  description: string;
  amount: number;
  isPaid?: boolean;
  paymentDate?: string | null;
  expenseTemplateId?: number | null;
  walletId?: number | null;
  statementImportId?: number | null;
  loanPaymentId?: number | null;
  creditInstallmentCurrent?: number | null;
  creditInstallmentTotal?: number | null;
  /**
   * When `isPaid` is true, whether to apply the wallet balance/credit delta.
   * Default true. Set false for historic catch-up when the wallet saldo is
   * already up to date (record the expense without re-subtracting).
   */
  applyWalletDelta?: boolean;
};

type UpdateExpenseInput = {
  id: number;
  ownerFilter: OwnerFilter;
  fortnightId?: number;
  categoryId?: number;
  description?: string;
  amount?: number;
  isPaid?: boolean;
  paymentDate?: string | null;
  walletId?: number | null;
};

type TogglePaidInput = {
  id: number;
  paid: boolean;
  ownerFilter: OwnerFilter;
  /**
   * When marking paid, whether to apply the wallet debit/credit.
   * Default true. Set false after the user confirms an over-balance catch-up.
   */
  applyWalletDelta?: boolean;
};

type DeleteExpenseInput = {
  id: number;
  ownerFilter: OwnerFilter;
};

export type ExpenseWithMeta = Awaited<
  ReturnType<typeof mapExpenseToTransactionDto>
>;

async function mapExpenseToTransactionDto(expense: ExpenseTransactionDtoSource) {
  return {
    id: expense.id,
    date: formatCalendarDate(expenseEffectiveDate(expense)),
    description: expense.description,
    amount: expense.amount,
    category: expense.category?.name ?? '',
    categoryIcon: expense.category?.icon ?? null,
    paymentMethod: expense.wallet?.name || 'Efectivo',
    type: 'expense' as const,
    is_paid: expense.is_paid,
    payment_date: expense.payment_date,
  };
}

export type ListExpensesOptions = {
  fortnightIds?: number[];
  is_paid?: boolean;
};

export async function listExpenses(
  userId: number,
  options?: ListExpensesOptions,
) {
  const memberships = await prisma.houseMember.findMany({
    where: { user_id: userId },
    select: { house_id: true },
  });
  const houseIds = memberships.map((m) => m.house_id);

  const where: {
    wallet: { OR: { user_id?: number; house_id?: { in: number[] } }[] };
    fortnight_id?: { in: number[] };
    is_paid?: boolean;
  } = {
    wallet: {
      OR: [{ user_id: userId }, { house_id: { in: houseIds } }],
    },
  };

  if (options?.fortnightIds !== undefined) {
    where.fortnight_id = { in: options.fortnightIds };
  }
  if (options?.is_paid !== undefined) {
    where.is_paid = options.is_paid;
  }

  return prisma.expense.findMany({
    where,
    include: {
      category: { select: { name: true, icon: true } },
      wallet: { select: { name: true } },
    },
    orderBy: { created_at: 'desc' },
  });
}

/** Lists expenses for the active owner only (personal or one house). */
export async function listExpensesByOwner(
  ownerFilter: OwnerFilter,
  options?: ListExpensesOptions,
) {
  const where: Prisma.ExpenseWhereInput = { ...ownerFilter };

  if (options?.fortnightIds !== undefined) {
    where.fortnight_id = { in: options.fortnightIds };
  }
  if (options?.is_paid !== undefined) {
    where.is_paid = options.is_paid;
  }

  return prisma.expense.findMany({
    where,
    include: {
      category: { select: { name: true, icon: true } },
      wallet: { select: { name: true } },
    },
    orderBy: { created_at: 'desc' },
  });
}

/** Creates expense + wallet delta inside an existing transaction (e.g. loan payment). */
export async function createExpenseInTransaction(
  tx: Prisma.TransactionClient,
  input: CreateExpenseInput,
) {
  const {
    fortnightId,
    categoryId,
    description,
    amount,
    isPaid = false,
    paymentDate,
    expenseTemplateId,
    walletId,
    statementImportId,
    loanPaymentId,
    creditInstallmentCurrent,
    creditInstallmentTotal,
    applyWalletDelta = true,
  } = input;

  const shouldApplyWalletDelta = isPaid && applyWalletDelta !== false;

  if (amount <= 0) {
    throw new DomainError('INVALID_AMOUNT', 'El monto debe ser mayor a 0');
  }

  if (categoryId != null) {
    const category = await tx.category.findUnique({
      where: { id: categoryId },
    });
    if (!category) {
      throw new DomainError('CATEGORY_NOT_FOUND', 'Categoría no encontrada');
    }
  }

  const fortnight = await tx.fortnight.findUnique({
    where: { id: fortnightId },
    select: { id: true, user_id: true, house_id: true, period: true },
  });

  if (
    !fortnight ||
    (fortnight.user_id == null && fortnight.house_id == null) ||
    (fortnight.user_id != null && fortnight.house_id != null)
  ) {
    throw new DomainError('INVALID_FORTNIGHT', 'Quincena no válida para este gasto');
  }

  const effectiveWalletId: number | null = walletId ?? null;
  let walletType: PaymentMethodType | null = null;

  if (isPaid && effectiveWalletId == null) {
    throw new DomainError('EXPENSE_WALLET_REQUIRED', 'La billetera es requerida para registrar un gasto como pagado');
  }

  if (effectiveWalletId) {
    const wallet = await tx.wallet.findUnique({
      where: { id: effectiveWalletId },
      select: {
        id: true,
        user_id: true,
        house_id: true,
        type: true,
        amount: true,
        credit_limit: true,
        temporary_credit_limit: true,
      },
    });
    if (!wallet) {
      throw new DomainError('WALLET_NOT_FOUND', 'Billetera no encontrada');
    }

    walletType = wallet.type;

    if (fortnight.user_id != null) {
      if (wallet.user_id !== fortnight.user_id || wallet.house_id !== null) {
        throw new DomainError('INVALID_WALLET_OWNER', 'La billetera no es de la misma cuenta personal que la quincena');
      }
    } else if (fortnight.house_id != null) {
      if (wallet.house_id !== fortnight.house_id || wallet.user_id !== null) {
        throw new DomainError('INVALID_WALLET_OWNER', 'La billetera no es de la misma casa que la quincena');
      }
    }

    if (shouldApplyWalletDelta) {
      assertPaidChargeAllowedForWallet(wallet, amount);
    }
  }

  let resolvedDueDay: number | null = null;
  if (expenseTemplateId) {
    const template = await tx.expenseTemplate.findUnique({
      where: { id: expenseTemplateId },
      select: { due_day: true, due_day_first_fortnight: true, due_day_second_fortnight: true },
    });
    if (template) {
      resolvedDueDay = resolveTemplateDueDay(fortnight.period, template) ?? null;
    }
  }

  const paymentYmd =
    paymentDate && isValidCalendarDateString(paymentDate) ? paymentDate : null;
  const dueDayFromPayment =
    paymentYmd != null ? Number(paymentYmd.slice(8, 10)) : null;

  const expense = await tx.expense.create({
    data: {
      fortnight_id: fortnightId,
      wallet_id: effectiveWalletId ?? undefined,
      category_id: categoryId ?? undefined,
      description,
      amount,
      is_paid: isPaid,
      wallet_debited: shouldApplyWalletDelta,
      payment_date: paymentYmd ? coerceToCalendarDayStart(paymentYmd) : null,
      expense_template_id: expenseTemplateId || null,
      due_day: dueDayFromPayment ?? resolvedDueDay,
      statement_import_id: statementImportId ?? null,
      loan_payment_id: loanPaymentId ?? null,
      credit_installment_current: creditInstallmentCurrent ?? null,
      credit_installment_total: creditInstallmentTotal ?? null,
      user_id: fortnight.user_id,
      house_id: fortnight.house_id,
    },
    include: {
      category: { select: { name: true, icon: true } },
      wallet: { select: { id: true, name: true } },
    },
  });

  if (
    shouldApplyWalletDelta &&
    expense.is_paid &&
    expense.wallet_id != null &&
    walletType != null
  ) {
    await applyWalletAmountDelta(
      tx,
      expense.wallet_id,
      getPaidExpenseWalletDelta(walletType, Number(expense.amount)),
    );
  }

  return expense;
}

export async function createExpense(input: CreateExpenseInput) {
  const created = await prisma.$transaction(async (tx) =>
    createExpenseInTransaction(tx, input),
  );
  return mapExpenseToTransactionDto(created);
}

const EXPENSE_UPDATE_SELECT = {
  id: true,
  amount: true,
  is_paid: true,
  wallet_debited: true,
  wallet_id: true,
  user_id: true,
  house_id: true,
  loan_payment_id: true,
  wallet: { select: { type: true } },
  transferAsUser: { select: { id: true } },
  credit_card_payment: { select: { id: true } },
  bank_charge_payment: { select: { id: true } },
} satisfies Prisma.ExpenseSelect;

type ExpenseForUpdate = Prisma.ExpenseGetPayload<{
  select: typeof EXPENSE_UPDATE_SELECT;
}>;

/** Loads the expense scoped to the owner and rejects rows generated by other flows. */
async function loadEditableExpense(
  client: Prisma.TransactionClient,
  id: number,
  ownerFilter: OwnerFilter,
): Promise<ExpenseForUpdate> {
  const existing = await client.expense.findFirst({
    where: { id, ...ownerFilter },
    select: EXPENSE_UPDATE_SELECT,
  });

  if (!existing) {
    throw new DomainError('P2025', 'Gasto no encontrado');
  }

  if (existing.transferAsUser != null) {
    throw new DomainError('EXPENSE_TRANSFER_LOCKED', TRANSFER_EXPENSE_LOCKED_MESSAGE);
  }

  if (existing.loan_payment_id != null) {
    throw new DomainError('EXPENSE_LOAN_PAYMENT_LOCKED', LOAN_PAYMENT_EXPENSE_LOCKED_MESSAGE);
  }

  if (existing.credit_card_payment != null || existing.bank_charge_payment != null) {
    throw new DomainError('EXPENSE_CARD_PAYMENT_LOCKED', CARD_PAYMENT_EXPENSE_LOCKED_MESSAGE);
  }

  return existing;
}

async function applyExpenseUpdate(
  client: Prisma.TransactionClient,
  existing: ExpenseForUpdate,
  input: UpdateExpenseInput,
) {
  const {
    id,
    ownerFilter,
    fortnightId,
    categoryId,
    description,
    amount,
    isPaid,
    paymentDate,
    walletId,
  } = input;

  let newOwner = { user_id: existing.user_id, house_id: existing.house_id };

  if (fortnightId !== undefined) {
    const ft = await client.fortnight.findFirst({
      where: { id: fortnightId, ...ownerFilter },
      select: { id: true, user_id: true, house_id: true },
    });

    if (
      !ft ||
      (ft.user_id == null && ft.house_id == null) ||
      (ft.user_id != null && ft.house_id != null)
    ) {
      throw new DomainError('INVALID_FORTNIGHT', 'Quincena no válida para este gasto');
    }

    newOwner = { user_id: ft.user_id, house_id: ft.house_id };
  }

  const currentWalletId = existing.wallet_id;
  const currentWalletType = existing.wallet?.type ?? null;
  const requestedWalletId = walletId ?? currentWalletId;
  const newWalletId = requestedWalletId ?? null;
  let newWalletType = currentWalletType;
  // Same wallet under the same owner was already validated when it was attached.
  const walletNeedsValidation =
    requestedWalletId !== currentWalletId || fortnightId !== undefined;

  if (requestedWalletId != null && walletNeedsValidation) {
    const wallet = await client.wallet.findFirst({
      where: { id: requestedWalletId, ...ownerFilter },
      select: { id: true, user_id: true, house_id: true, type: true },
    });

    if (!wallet) {
      throw new DomainError('WALLET_NOT_FOUND', 'Billetera no encontrada');
    }

    if (newOwner.user_id != null) {
      if (wallet.user_id !== newOwner.user_id || wallet.house_id !== null) {
        throw new DomainError('INVALID_WALLET_OWNER', 'La billetera no es de la misma cuenta personal que la quincena');
      }
    } else if (newOwner.house_id != null) {
      if (wallet.house_id !== newOwner.house_id || wallet.user_id !== null) {
        throw new DomainError('INVALID_WALLET_OWNER', 'La billetera no es de la misma casa que la quincena');
      }
    }

    newWalletType = wallet.type;
  }

  const currentIsPaid = existing.is_paid;
  const newIsPaid = isPaid !== undefined ? isPaid : currentIsPaid;

  if (newIsPaid && newWalletId == null) {
    throw new DomainError('EXPENSE_WALLET_REQUIRED', 'La billetera es requerida para registrar un gasto como pagado');
  }

  const currentAmount = existing.amount;
  const newAmount = amount !== undefined ? amount : currentAmount;

  type WalletDeltaMap = Record<number, number>;
  const deltas: WalletDeltaMap = {};

  const addDelta = (walletIdNum: number | null, delta: number) => {
    if (!walletIdNum) return;
    deltas[walletIdNum] = (deltas[walletIdNum] ?? 0) + delta;
  };

  // A row saved "sin descontar" never moved its wallet, so there is nothing to give back.
  const currentWalletMoved = currentIsPaid && existing.wallet_debited !== false;

  // A row that stays paid "sin descontar" keeps not moving any wallet.
  const keepsUndebited =
    newIsPaid && currentIsPaid && existing.wallet_debited === false;

  if (currentWalletMoved && currentWalletId != null && currentWalletType != null) {
    addDelta(
      currentWalletId,
      -getPaidExpenseWalletDelta(currentWalletType, Number(currentAmount)),
    );
  }

  if (newIsPaid && !keepsUndebited && newWalletId != null && newWalletType != null) {
    addDelta(
      newWalletId,
      getPaidExpenseWalletDelta(newWalletType, Number(newAmount)),
    );
  }

  for (const [walletIdStr, delta] of Object.entries(deltas)) {
    if (delta === 0) continue;
    const walletIdNum = Number(walletIdStr);
    const w = await client.wallet.findUnique({
      where: { id: walletIdNum },
      select: {
        type: true,
        amount: true,
        credit_limit: true,
        temporary_credit_limit: true,
      },
    });
    if (!w) continue;
    const projected = Number(w.amount) + delta;
    if (isCreditWalletType(w.type)) {
      const limit = getEffectiveCreditLimit(w);
      if (limit != null && projected > limit) {
        throw new DomainError('CREDIT_LIMIT_EXCEEDED', 'El gasto supera el crédito disponible');
      }
    } else if (isSpendableCashWalletType(w.type) && projected < 0) {
      throw new DomainError('INSUFFICIENT_WALLET_BALANCE', 'Saldo insuficiente en la billetera');
    }
  }

  for (const [walletIdStr, delta] of Object.entries(deltas)) {
    const walletIdNum = Number(walletIdStr);
    await applyWalletAmountDelta(client, walletIdNum, delta);
  }

  const updateData: Record<string, unknown> = {};
  updateData.wallet_debited = newIsPaid && !keepsUndebited;
  if (fortnightId !== undefined) updateData.fortnight_id = fortnightId;
  if (walletId !== undefined) updateData.wallet_id = newWalletId;
  if (categoryId !== undefined) updateData.category_id = categoryId;
  if (description !== undefined) updateData.description = description;
  if (amount !== undefined) updateData.amount = amount;
  if (isPaid !== undefined) updateData.is_paid = isPaid;
  if (paymentDate !== undefined) {
    updateData.payment_date = paymentDate
      ? coerceToCalendarDayStart(paymentDate)
      : null;
    if (paymentDate && isValidCalendarDateString(paymentDate)) {
      updateData.due_day = Number(paymentDate.slice(8, 10));
    }
  }

  updateData.user_id = newOwner.user_id;
  updateData.house_id = newOwner.house_id;

  return client.expense.update({
    where: { id },
    data: updateData,
    include: {
      category: { select: { name: true, icon: true } },
      wallet: { select: { name: true, type: true } },
    },
  });
}

export async function updateExpense(input: UpdateExpenseInput) {
  const { id, ownerFilter, categoryId, amount, isPaid } = input;

  if (amount !== undefined && amount <= 0) {
    throw new DomainError('INVALID_AMOUNT', 'El monto debe ser mayor a 0');
  }

  if (categoryId) {
    const category = await prisma.category.findFirst({
      where: { id: categoryId, ...ownerFilter },
    });
    if (!category) {
      throw new DomainError('CATEGORY_NOT_FOUND', 'Categoría no encontrada');
    }
  }

  const existing = await loadEditableExpense(prisma, id, ownerFilter);

  // Unpaid rows that stay unpaid never move wallet balances, so they skip the
  // interactive transaction (and its BEGIN/COMMIT round trips).
  const touchesWalletBalances = existing.is_paid || isPaid === true;
  const updated = touchesWalletBalances
    ? await prisma.$transaction(async (tx) =>
        applyExpenseUpdate(
          tx,
          await loadEditableExpense(tx, id, ownerFilter),
          input,
        ),
      )
    : await applyExpenseUpdate(prisma, existing, input);

  return mapExpenseToTransactionDto(updated);
}

export async function toggleExpensePaid(input: TogglePaidInput) {
  const { id, paid, ownerFilter, applyWalletDelta = true } = input;
  const shouldApplyWalletDelta = applyWalletDelta !== false;

  const updated = await prisma.$transaction(async (tx) => {
    const existing = await tx.expense.findFirst({
      where: { id, ...ownerFilter },
      include: {
        category: { select: { name: true, icon: true } },
        wallet: { select: { id: true, name: true, type: true } },
        loan_payment: { select: { id: true } },
      },
    });

    if (!existing) {
      throw new DomainError('P2025', 'Gasto no encontrado');
    }

    const linkedTransfer = await tx.transfer.findFirst({
      where: { user_expense_id: id },
    });

    if (linkedTransfer) {
      throw new DomainError('EXPENSE_TRANSFER_LOCKED', TRANSFER_EXPENSE_LOCKED_MESSAGE);
    }

    if (existing.loan_payment != null) {
      throw new DomainError('EXPENSE_LOAN_PAYMENT_LOCKED', LOAN_PAYMENT_EXPENSE_LOCKED_MESSAGE);
    }

    await assertNotCardPaymentGeneratedExpense(tx, id);

    const wasPaid = existing.is_paid;
    const willBePaid = paid;

    if (willBePaid && existing.wallet_id == null) {
      throw new DomainError('EXPENSE_WALLET_REQUIRED', 'Asigna una billetera antes de marcar el gasto como pagado');
    }

    if (
      existing.wallet_id != null &&
      existing.wallet?.type != null &&
      wasPaid !== willBePaid &&
      (willBePaid ? shouldApplyWalletDelta : existing.wallet_debited !== false)
    ) {
      if (willBePaid) {
        const w = await tx.wallet.findUnique({
          where: { id: existing.wallet_id },
          select: {
            type: true,
            amount: true,
            credit_limit: true,
            temporary_credit_limit: true,
          },
        });
        if (w) {
          assertPaidChargeAllowedForWallet(w, Number(existing.amount));
        }
      }

      const expenseDelta = getPaidExpenseWalletDelta(
        existing.wallet.type,
        Number(existing.amount),
      );

      if (willBePaid) {
        await applyWalletAmountDelta(tx, existing.wallet_id, expenseDelta);
      } else {
        await applyWalletAmountDelta(tx, existing.wallet_id, -expenseDelta);
      }
    }

    const expense = await tx.expense.update({
      where: { id },
      data: {
        is_paid: willBePaid,
        wallet_debited:
          wasPaid === willBePaid
            ? existing.wallet_debited
            : willBePaid && shouldApplyWalletDelta,
        payment_date: willBePaid
          ? startOfCalendarDay(todayCalendarDate())
          : null,
      },
      include: {
        category: { select: { name: true, icon: true } },
        wallet: { select: { name: true, type: true } },
      },
    });

    return expense;
  });

  return updated;
}

export async function deleteExpense(input: DeleteExpenseInput) {
  const { id, ownerFilter } = input;

  await prisma.$transaction(async (tx) => {
    const expense = await tx.expense.findFirst({
      where: { id, ...ownerFilter },
      select: {
        id: true,
        wallet_id: true,
        amount: true,
        is_paid: true,
        wallet_debited: true,
        wallet: { select: { type: true } },
        transferAsUser: { select: { id: true } },
        loan_payment: { select: { id: true } },
      },
    });

    if (!expense) {
      throw new DomainError('P2025', 'Gasto no encontrado');
    }

    if (expense.transferAsUser != null) {
      throw new DomainError('EXPENSE_TRANSFER_LOCKED', TRANSFER_EXPENSE_LOCKED_MESSAGE);
    }

    if (expense.loan_payment != null) {
      throw new DomainError('EXPENSE_LOAN_PAYMENT_LOCKED', LOAN_PAYMENT_EXPENSE_LOCKED_MESSAGE);
    }

    await assertNotCardPaymentGeneratedExpense(tx, id);

    if (
      expense.is_paid === true &&
      expense.wallet_debited !== false &&
      expense.wallet_id != null &&
      expense.wallet?.type != null
    ) {
      const expenseDelta = getPaidExpenseWalletDelta(
        expense.wallet.type,
        Number(expense.amount),
      );

      await applyWalletAmountDelta(tx, expense.wallet_id, -expenseDelta);
    }

    await tx.expense.delete({
      where: { id },
    });
  });
}

import { coerceToCalendarDate, formatCalendarDate } from '@/lib/calendar-dates';
import { getCalendarFortnightRefForYmd } from '@/lib/fortnight-calendar';
import { resolveOrCreateFortnight } from '@/lib/fortnights';
import { assertOwnedCategoryOfKind } from '@/lib/finance/category.service';
import { incomeLabel } from '@/lib/finance/income-label';
import prisma from '@/lib/prisma';
import {
  applyWalletAmountDelta,
  isFundingWalletType,
} from '@/lib/finance/wallet-accounting';
import type { PaymentMethodType, Prisma } from '@/generated/prisma/client';
import type { IncomeDetailDto } from '@/types/income';
import type { OwnerFilter } from '@/lib/server/get-owner-context';
import { DomainError } from '@/lib/finance/domain-error';

export const INCOME_WALLET_REQUIRED_MESSAGE =
  'La billetera es requerida. Asigna una billetera de efectivo o débito a este ingreso.';

export const INCOME_WALLET_TYPE_MESSAGE =
  'La billetera debe ser de efectivo o débito.';

export const INCOME_WALLET_NOT_FOUND_MESSAGE =
  'Billetera no encontrada en este contexto';

export const INCOME_OVERRIDE_LOCKED_MESSAGE =
  'Este monto es el ajuste manual de la quincena. Cámbialo en el Panel, en Modificar ingresos.';

export const INCOME_TRANSFER_LOCKED_MESSAGE =
  'Este ingreso viene de una transferencia de un miembro a la casa. No se puede modificar ni eliminar por separado: quien la hizo puede corregirla o deshacerla completa en Operaciones.';

const INCOME_CHANGED_MESSAGE =
  'El ingreso cambió mientras lo tenías abierto. Vuelve a abrirlo e intenta de nuevo.';

export class IncomeServiceError extends Error {
  status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.name = 'IncomeServiceError';
    this.status = status;
  }
}

/** Keeps the current wallet unless the edit assigns a new one. */
export const resolveIncomeWalletId = (
  existingWalletId: number | null,
  providedWalletId: number | undefined,
): number => {
  const next =
    providedWalletId !== undefined ? providedWalletId : existingWalletId;
  if (next == null) {
    throw new IncomeServiceError(INCOME_WALLET_REQUIRED_MESSAGE);
  }
  return next;
};

/**
 * Incomes count as fortnight income and as Liquidez, so they must land in a
 * funding wallet (efectivo/débito). Goal wallets sit outside liquidity and are
 * filled with Transferir dinero; cards are paid with a card payment. Create
 * and edit share this rule so an income can always be edited where it was
 * recorded.
 */
export const assertIncomeFundingWallet = (
  wallet: { type: PaymentMethodType } | null,
): void => {
  if (wallet == null) {
    throw new IncomeServiceError(INCOME_WALLET_NOT_FOUND_MESSAGE);
  }
  if (!isFundingWalletType(wallet.type)) {
    throw new IncomeServiceError(INCOME_WALLET_TYPE_MESSAGE);
  }
};

export type CreateIncomeForOwnerInput = {
  fortnightId: number;
  walletId: number;
  amount: number;
  description?: string | null;
  receivedAt: string;
  incomeTemplateId?: number | null;
};

export type UpdateIncomeForOwnerInput = {
  id: number;
  ownerFilter: OwnerFilter;
  amount: number;
  walletId?: number;
  forceWalletCredit?: boolean;
};

export async function listIncomesForFortnight(
  ownerFilter: OwnerFilter,
  fortnightId: number,
) {
  const fortnight = await prisma.fortnight.findFirst({
    where: { id: fortnightId, ...ownerFilter },
    select: { id: true },
  });
  if (!fortnight) {
    throw new DomainError('VALIDATION', 'Quincena no válida para este contexto');
  }

  const incomes = await prisma.income.findMany({
    where: { ...ownerFilter, fortnight_id: fortnightId },
    orderBy: { received_at: 'asc' },
    include: {
      wallet: { select: { id: true, name: true } },
    },
  });

  return incomes.map((income) => ({
    id: income.id,
    amount: Number(income.amount),
    source: income.source,
    received_at: formatCalendarDate(income.received_at),
    fortnight_id: income.fortnight_id,
    income_template_id: income.income_template_id,
    wallet_id: income.wallet_id,
    wallet_name: income.wallet?.name ?? null,
  }));
}

export async function createIncomeForOwner(
  ownerFilter: OwnerFilter,
  input: CreateIncomeForOwnerInput,
) {
  const wallet = await prisma.wallet.findFirst({
    where: { id: input.walletId, ...ownerFilter },
    select: { id: true, type: true },
  });
  if (!wallet) {
    throw new DomainError('NOT_FOUND', 'Billetera no encontrada en este contexto');
  }
  assertIncomeFundingWallet(wallet);

  const fortnight = await prisma.fortnight.findFirst({
    where: { id: input.fortnightId, ...ownerFilter },
    select: { id: true },
  });
  if (!fortnight) {
    throw new DomainError('VALIDATION', 'Quincena no válida para este contexto');
  }

  return prisma.$transaction(async (tx) => {
    const income = await tx.income.create({
      data: {
        fortnight_id: input.fortnightId,
        amount: input.amount,
        source: input.description?.trim() ? input.description.trim() : null,
        received_at: coerceToCalendarDate(input.receivedAt),
        income_template_id: input.incomeTemplateId ?? null,
        wallet_id: input.walletId,
        wallet_credited: true,
        ...ownerFilter,
      },
    });

    await applyWalletAmountDelta(tx, input.walletId, input.amount);

    const updatedWallet = await tx.wallet.findUnique({
      where: { id: input.walletId },
      select: { amount: true },
    });

    return {
      income_id: income.id,
      amount: Number(income.amount),
      received_at: input.receivedAt,
      wallet_id: input.walletId,
      new_balance: updatedWallet ? Number(updatedWallet.amount) : null,
    };
  });
}

const toCents = (value: number) => Math.round(value * 100) / 100;

export const LINKED_TRANSFER = { transferAsHouse: { select: { id: true } } } as const;

/**
 * True when the amount is already inside a wallet balance. The house wallet of
 * a transfer always got the money when it was made, whatever the mark says:
 * transfers saved before MIC-31 are marked as not credited.
 */
export const isIncomeReceived = (income: {
  wallet_id: number | null;
  wallet_credited: boolean | null;
  transferAsHouse?: { id: number } | null;
}): boolean =>
  income.wallet_credited === true ||
  (income.wallet_id != null &&
    (income.wallet_credited == null || income.transferAsHouse != null));

/**
 * The house income of a transfer must keep matching its personal expense. It
 * can still be received (wallet and category chosen once, same amount); any
 * other change is refused, as in the edit form.
 */
export const assertTransferIncomeKept = (
  income: {
    amount: unknown;
    wallet_id: number | null;
    category_id: number | null;
    transferAsHouse?: { id: number } | null;
  },
  next: { amount: number; walletId?: number; categoryId?: number; forceWalletCredit?: boolean },
): void => {
  if (income.transferAsHouse == null) return;
  const received = income.wallet_id != null;
  const kept =
    toCents(next.amount) === toCents(Number(income.amount)) &&
    (!received || next.walletId === undefined || next.walletId === income.wallet_id) &&
    (!received || next.forceWalletCredit !== true) &&
    (income.category_id == null ||
      next.categoryId === undefined ||
      next.categoryId === income.category_id);
  if (!kept) throw new DomainError('INCOME_LOCKED', INCOME_TRANSFER_LOCKED_MESSAGE);
};

/** Same wallet delta rules as PUT /api/incomes?id=… */
export async function updateIncomeForOwner(input: UpdateIncomeForOwnerInput) {
  const income = await prisma.income.findFirst({
    where: { id: input.id, ...input.ownerFilter },
    include: LINKED_TRANSFER,
  });
  if (!income) {
    throw new DomainError('NOT_FOUND', 'Ingreso no encontrado');
  }

  if (income.source === '__OVERRIDE__') {
    throw new DomainError('VALIDATION', INCOME_OVERRIDE_LOCKED_MESSAGE);
  }
  assertTransferIncomeKept(income, input);

  const oldAmount = Number(income.amount);
  const newAmount = input.amount;
  const oldWalletId = income.wallet_id;
  const wasCredited = isIncomeReceived(income);
  const newWalletId = resolveIncomeWalletId(oldWalletId, input.walletId);

  const walletForIncome = await prisma.wallet.findFirst({
    where: { id: newWalletId, ...input.ownerFilter },
    select: { id: true, type: true },
  });
  assertIncomeFundingWallet(walletForIncome);

  const updated = await prisma.$transaction(async (tx) => {
    // Before the wallets, and only if the row is as it was read: two receipts at once credit one time.
    const saved = await orChanged(
      tx.income.update({
        where: asRead(income),
        data: {
          amount: newAmount,
          wallet_id: newWalletId,
          wallet_credited: true,
        },
      }),
    );

    if (!wasCredited && newWalletId != null) {
      await applyWalletAmountDelta(tx, newWalletId, newAmount);
    } else if (wasCredited && oldWalletId != null && newWalletId != null) {
      if (oldWalletId === newWalletId) {
        if (input.forceWalletCredit === true) {
          await applyWalletAmountDelta(tx, newWalletId, newAmount);
        } else {
          const delta = newAmount - oldAmount;
          if (delta !== 0) {
            await applyWalletAmountDelta(tx, newWalletId, delta);
          }
        }
      } else {
        await applyWalletAmountDelta(tx, oldWalletId, -oldAmount);
        await applyWalletAmountDelta(tx, newWalletId, newAmount);
      }
    }

    return saved;
  });

  const wallet = await prisma.wallet.findUnique({
    where: { id: updated.wallet_id ?? undefined },
    select: { amount: true, name: true },
  });

  return {
    income_id: updated.id,
    amount: Number(updated.amount),
    received_at: formatCalendarDate(updated.received_at),
    wallet_id: updated.wallet_id,
    wallet_name: wallet?.name ?? null,
    new_balance: wallet ? Number(wallet.amount) : null,
  };
}

/** Why an income cannot be edited or deleted on its own; null when it can. */
export const incomeLockReason = (income: {
  source: string | null;
  transferAsHouse?: { id: number } | null;
}): string | null => {
  if (income.source === '__OVERRIDE__') return INCOME_OVERRIDE_LOCKED_MESSAGE;
  if (income.transferAsHouse != null) return INCOME_TRANSFER_LOCKED_MESSAGE;
  return null;
};

const assertIncomeUnlocked = (income: Parameters<typeof incomeLockReason>[0]) => {
  const reason = incomeLockReason(income);
  if (reason != null) throw new DomainError('INCOME_LOCKED', reason);
};

/** True when the amount is already inside a wallet balance. */
const isCredited = (income: { wallet_credited: boolean | null; wallet_id: number | null }) =>
  income.wallet_credited !== false && income.wallet_id != null;

/**
 * The write only matches the row as it was read. Two edits at once would
 * otherwise both move the wallet from the same starting amount.
 */
export const asRead = (income: {
  id: number;
  amount: Prisma.Decimal;
  wallet_id: number | null;
  wallet_credited: boolean;
}) => ({
  id: income.id,
  amount: income.amount,
  wallet_id: income.wallet_id,
  wallet_credited: income.wallet_credited,
});

export const orChanged = async <T>(write: Promise<T>): Promise<T> => {
  try {
    return await write;
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'P2025') {
      throw new DomainError('INCOME_CHANGED', INCOME_CHANGED_MESSAGE, 409);
    }
    throw error;
  }
};

/** One income with what its edit form and delete confirmation need. */
export async function getIncomeDetailForOwner(
  id: number,
  ownerFilter: OwnerFilter,
): Promise<IncomeDetailDto> {
  const income = await prisma.income.findFirst({
    where: { id, ...ownerFilter },
    include: {
      ...LINKED_TRANSFER,
      income_template: { select: { name: true, source: true } },
      wallet: {
        select: { id: true, name: true, type: true, amount: true, provider_icon_key: true },
      },
    },
  });
  if (!income) throw new DomainError('NOT_FOUND', 'Ingreso no encontrado');

  return {
    id: income.id,
    name: incomeLabel({
      source: income.source,
      templateName: income.income_template?.name ?? null,
      templateSource: income.income_template?.source ?? null,
    }),
    amount: Number(income.amount),
    date: formatCalendarDate(income.received_at),
    categoryId: income.category_id,
    wallet: income.wallet ? { ...income.wallet, amount: Number(income.wallet.amount) } : null,
    credited: isCredited(income),
    lockedReason: incomeLockReason(income),
    transferId: income.transferAsHouse?.id ?? null,
  };
}

export type EditIncomeForOwnerInput = {
  id: number;
  ownerFilter: OwnerFilter;
  source?: string;
  amount?: number;
  /** YYYY-MM-DD. A new day moves the income to the quincena that holds it. */
  receivedAt?: string;
  walletId?: number;
  categoryId?: number;
};

/**
 * Edits an income in place. A credited income carries its money along: the old
 * wallet gives back the old amount and the new one receives the new amount. An
 * income that was never credited moves no balance and stays uncredited.
 */
export async function editIncomeForOwner(input: EditIncomeForOwnerInput) {
  const { id, ownerFilter } = input;
  const ownerType = ownerFilter.house_id != null ? 'house' : 'user';
  const ownerId = (ownerFilter.house_id ?? ownerFilter.user_id) as number;

  return prisma.$transaction(async (tx) => {
    const income = await tx.income.findFirst({
      where: { id, ...ownerFilter },
      include: LINKED_TRANSFER,
    });
    if (!income) throw new DomainError('NOT_FOUND', 'Ingreso no encontrado');
    assertIncomeUnlocked(income);

    const oldAmount = Number(income.amount);
    const newAmount = input.amount ?? oldAmount;
    const newWalletId = input.walletId ?? income.wallet_id;
    const credited = isCredited(income);

    if (newWalletId !== income.wallet_id) {
      assertIncomeFundingWallet(
        await tx.wallet.findFirst({
          where: { id: newWalletId as number, ...ownerFilter },
          select: { type: true },
        }),
      );
    }
    if (input.categoryId !== undefined && input.categoryId !== income.category_id) {
      await assertOwnedCategoryOfKind(tx, ownerType, ownerId, input.categoryId, 'INCOME');
    }

    let fortnightId = income.fortnight_id;
    const dateChanged =
      input.receivedAt !== undefined &&
      input.receivedAt !== formatCalendarDate(income.received_at);
    if (dateChanged) {
      const ref = getCalendarFortnightRefForYmd(input.receivedAt as string);
      const fortnight = await resolveOrCreateFortnight({ ownerType, ownerId, ...ref, tx });
      fortnightId = fortnight.id;
    }

    const updated = await orChanged(
      tx.income.update({
        where: asRead(income),
        data: {
          amount: newAmount,
          wallet_id: newWalletId,
          wallet_credited: credited,
          fortnight_id: fortnightId,
          ...(input.source !== undefined ? { source: input.source } : {}),
          ...(input.categoryId !== undefined ? { category_id: input.categoryId } : {}),
          ...(dateChanged
            ? { received_at: coerceToCalendarDate(input.receivedAt as string) }
            : {}),
        },
      }),
    );

    if (credited) {
      if (newWalletId === income.wallet_id) {
        await applyWalletAmountDelta(tx, newWalletId as number, toCents(newAmount - oldAmount));
      } else {
        await applyWalletAmountDelta(tx, income.wallet_id as number, -oldAmount);
        await applyWalletAmountDelta(tx, newWalletId as number, newAmount);
      }
    }

    return updated;
  });
}

/** Gives the money back when it was credited, then deletes the income row. */
export async function deleteIncomeForOwner(
  id: number,
  ownerFilter: OwnerFilter,
) {
  await prisma.$transaction(async (tx) => {
    const income = await tx.income.findFirst({
      where: { id, ...ownerFilter },
      include: LINKED_TRANSFER,
    });
    if (!income) throw new DomainError('NOT_FOUND', 'Ingreso no encontrado');
    assertIncomeUnlocked(income);

    await orChanged(tx.income.delete({ where: asRead(income) }));
    if (isCredited(income)) {
      await applyWalletAmountDelta(tx, income.wallet_id as number, -Number(income.amount));
    }
  });

  return { deleted: true, income_id: id };
}

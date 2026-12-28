import { Prisma } from '@/generated/prisma/client';
import {
  coerceToCalendarDate,
  coerceToCalendarDayStart,
  formatCalendarDate,
} from '@/lib/calendar-dates';
import { getCalendarFortnightRefForYmd } from '@/lib/fortnight-calendar';
import { resolveOrCreateFortnight } from '@/lib/fortnights';
import { DomainError } from '@/lib/finance/domain-error';
import { assertIncomeFundingWallet, isIncomeReceived } from '@/lib/finance/income.service';
import {
  HOUSE_INCOME_DEFAULT_SOURCE,
  USER_EXPENSE_DEFAULT_DESCRIPTION,
} from '@/lib/finance/transfer.service';
import {
  applyWalletAmountDelta,
  assertPaidChargeAllowedForWallet,
  getPaidExpenseWalletDelta,
} from '@/lib/finance/wallet-accounting';
import { assertWalletBalanceAllowed } from '@/lib/finance/wallet.service';
import prisma from '@/lib/prisma';
import type { OwnerContextSuccess } from '@/lib/server/get-owner-context';
import type { HouseTransferDetailDto } from '@/types/house-transfer';

/**
 * Changes to a member-to-house transfer after it was made. Its expense and its
 * income are locked everywhere else, so this is the only place that moves them,
 * always the two together.
 */

type Caller = Pick<OwnerContextSuccess, 'userId' | 'ownerType' | 'ownerId'>;

const NOT_FOUND_MESSAGE = 'Esta transferencia ya no existe. Puede que ya se haya deshecho.';
const CHANGED_MESSAGE =
  'La transferencia cambió mientras la tenías abierta. Vuelve a abrirla e intenta de nuevo.';
const NOT_MEMBER_MESSAGE =
  'Ya no eres miembro de esta casa, así que no puedes mover su dinero.';

const TRANSFER_INCLUDE = {
  user: { select: { name: true } },
  house: { select: { name: true } },
  user_expense: { include: { wallet: true } },
  house_income: { include: { wallet: true, transferAsHouse: { select: { id: true } } } },
} satisfies Prisma.TransferInclude;

type LoadedTransfer = Prisma.TransferGetPayload<{ include: typeof TRANSFER_INCLUDE }>;

/** Only a transfer of the active context: the caller's own, or one into the active house. */
const findTransfer = async (client: Prisma.TransactionClient, id: number, caller: Caller) => {
  const transfer = await client.transfer.findFirst({
    where: {
      id,
      type: 'USER_TO_HOUSE',
      ...(caller.ownerType === 'user' ? { user_id: caller.ownerId } : { house_id: caller.ownerId }),
    },
    include: TRANSFER_INCLUDE,
  });
  if (!transfer) throw new DomainError('NOT_FOUND', NOT_FOUND_MESSAGE);
  return transfer;
};

/**
 * Holds the transfer, its income and the wallets until the transaction ends, so
 * two changes at once run one after the other and the second one reads what the
 * first one left.
 */
const lockTransfer = async (
  tx: Prisma.TransactionClient,
  id: number,
  caller: Caller,
  extraWalletId?: number,
) => {
  await tx.$queryRaw`SELECT id FROM "Transfer" WHERE id = ${id} FOR UPDATE`;
  await tx.$queryRaw`SELECT i.id FROM "Income" i JOIN "Transfer" t ON t.house_income_id = i.id WHERE t.id = ${id} FOR UPDATE OF i`;
  const { user_expense, house_income } = await findTransfer(tx, id, caller);
  const walletIds = [user_expense?.wallet_id, house_income?.wallet_id, extraWalletId].filter(
    (walletId) => walletId != null,
  );
  if (walletIds.length > 0) {
    await tx.$queryRaw`SELECT id FROM "Wallet" WHERE id = ANY(${walletIds}) ORDER BY id FOR UPDATE`;
  }
  return findTransfer(tx, id, caller);
};

const isMember = async (client: Prisma.TransactionClient, houseId: number, userId: number) =>
  (await client.houseMember.findFirst({
    where: { house_id: houseId, user_id: userId },
    select: { id: true },
  })) != null;

/** The personal wallet the money left, if it left one. */
const debitedWallet = ({ user_expense: expense }: LoadedTransfer) =>
  expense != null && expense.is_paid && expense.wallet_debited !== false ? expense.wallet : null;

/** The house wallet the money entered, if it entered one. */
const creditedWallet = ({ house_income: income }: LoadedTransfer) =>
  income != null && isIncomeReceived(income) ? income.wallet : null;

const transferDate = ({ user_expense, house_income, created_at }: LoadedTransfer) =>
  formatCalendarDate(user_expense?.payment_date ?? house_income?.received_at ?? created_at);

const versionOf = (transfer: LoadedTransfer) =>
  [
    Number(transfer.amount).toFixed(2),
    transferDate(transfer),
    creditedWallet(transfer)?.id ?? 'pendiente',
  ].join('_');

const notSenderMessage = (name: string) =>
  `Esta transferencia la hizo ${name}. Solo ${name} puede corregirla o deshacerla.`;

const assertCanChange = async (
  tx: Prisma.TransactionClient,
  transfer: LoadedTransfer,
  caller: Caller,
  version: string,
) => {
  if (transfer.user_id !== caller.userId) {
    throw new DomainError('TRANSFER_FORBIDDEN', notSenderMessage(transfer.user.name), 403);
  }
  if (!(await isMember(tx, transfer.house_id, caller.userId))) {
    throw new DomainError('NOT_HOUSE_MEMBER', NOT_MEMBER_MESSAGE, 403);
  }
  if (versionOf(transfer) !== version) {
    throw new DomainError('TRANSFER_CHANGED', CHANGED_MESSAGE, 409);
  }
};

/** Moves both wallets from the amount they hold for this transfer to the new one. */
const moveBalances = async (
  tx: Prisma.TransactionClient,
  transfer: LoadedTransfer,
  newAmount: number,
) => {
  const extra = Math.round((newAmount - Number(transfer.amount)) * 100) / 100;
  if (extra === 0) return;

  const from = debitedWallet(transfer);
  if (from) {
    // Taking more follows the edit of a paid expense: the wallet must have it.
    if (extra > 0) assertPaidChargeAllowedForWallet(from, extra);
    const delta = Math.sign(extra) * getPaidExpenseWalletDelta(from.type, extra);
    await applyWalletAmountDelta(tx, from.id, delta);
  }
  const to = creditedWallet(transfer);
  if (to) {
    // Taking money out follows the delete of an income: only cash and debit go below zero.
    if (extra < 0) assertWalletBalanceAllowed(to.type, Number(to.amount) + extra);
    await applyWalletAmountDelta(tx, to.id, extra);
  }
};

const toDetail = (
  transfer: LoadedTransfer,
  caller: Caller,
  member: boolean,
): HouseTransferDetailDto => {
  const isSender = transfer.user_id === caller.userId;
  const from = isSender ? debitedWallet(transfer) : null;
  const to = member ? creditedWallet(transfer) : null;
  return {
    id: transfer.id,
    amount: Number(transfer.amount),
    date: transferDate(transfer),
    note: transfer.note,
    userName: transfer.user.name,
    houseId: transfer.house_id,
    houseName: transfer.house.name,
    version: versionOf(transfer),
    canChange: isSender && member,
    canReceive: member && transfer.house_income != null && creditedWallet(transfer) == null,
    lockedReason: !isSender
      ? notSenderMessage(transfer.user.name)
      : member
        ? null
        : NOT_MEMBER_MESSAGE,
    personal: from ? { walletName: from.name, balance: Number(from.amount) } : null,
    house: to ? { walletName: to.name, balance: Number(to.amount) } : null,
  };
};

export async function getHouseTransferDetail(
  id: number,
  caller: Caller,
): Promise<HouseTransferDetailDto> {
  const transfer = await findTransfer(prisma, id, caller);
  return toDetail(transfer, caller, await isMember(prisma, transfer.house_id, caller.userId));
}

export type CorrectHouseTransferInput = {
  version: string;
  amount?: number;
  /** YYYY-MM-DD. A new day moves each half to the quincena that holds it. */
  date?: string;
  /** Empty removes the note. */
  note?: string;
};

/** Changes amount, date or note on both halves, and both balances with them. */
export async function correctHouseTransfer(
  id: number,
  caller: Caller,
  input: CorrectHouseTransferInput,
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const transfer = await lockTransfer(tx, id, caller);
    await assertCanChange(tx, transfer, caller, input.version);

    const amount = Math.round((input.amount ?? Number(transfer.amount)) * 100) / 100;
    const note = input.note === undefined ? transfer.note : input.note.trim() || null;
    const renamed = note !== transfer.note;
    const date =
      input.date !== undefined && input.date !== transferDate(transfer) ? input.date : null;
    const fortnightFor = async (ownerType: 'user' | 'house', ownerId: number) =>
      (
        await resolveOrCreateFortnight({
          ownerType,
          ownerId,
          ...getCalendarFortnightRefForYmd(date as string),
          tx,
        })
      ).id;

    await moveBalances(tx, transfer, amount);
    await tx.transfer.update({ where: { id }, data: { amount, note } });
    if (transfer.user_expense) {
      await tx.expense.update({
        where: { id: transfer.user_expense.id },
        data: {
          amount,
          ...(renamed ? { description: note ?? USER_EXPENSE_DEFAULT_DESCRIPTION } : {}),
          ...(date
            ? {
                payment_date: coerceToCalendarDayStart(date),
                fortnight_id: await fortnightFor('user', transfer.user_id),
              }
            : {}),
        },
      });
    }
    if (transfer.house_income) {
      await tx.income.update({
        where: { id: transfer.house_income.id },
        data: {
          amount,
          // Transfers saved before MIC-31 have the money in the wallet and the wrong mark.
          wallet_credited: creditedWallet(transfer) != null,
          ...(renamed ? { source: note ?? HOUSE_INCOME_DEFAULT_SOURCE } : {}),
          ...(date
            ? {
                received_at: coerceToCalendarDate(date),
                fortnight_id: await fortnightFor('house', transfer.house_id),
              }
            : {}),
        },
      });
    }
  });
}

/** Removes both halves and the transfer; the money goes back only where it had moved. */
export async function undoHouseTransfer(
  id: number,
  caller: Caller,
  version: string,
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const transfer = await lockTransfer(tx, id, caller);
    await assertCanChange(tx, transfer, caller, version);

    await moveBalances(tx, transfer, 0);
    await tx.transfer.delete({ where: { id } });
    if (transfer.user_expense) {
      await tx.expense.delete({ where: { id: transfer.user_expense.id } });
    }
    if (transfer.house_income) {
      await tx.income.delete({ where: { id: transfer.house_income.id } });
    }
  });
}

/** Puts a transfer saved without a house wallet into one, once. Any member may, as with any income. */
export async function receiveHouseTransfer(
  id: number,
  caller: Caller,
  walletId: number,
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const transfer = await lockTransfer(tx, id, caller, walletId);
    if (!(await isMember(tx, transfer.house_id, caller.userId))) {
      throw new DomainError('NOT_HOUSE_MEMBER', NOT_MEMBER_MESSAGE, 403);
    }
    const received = creditedWallet(transfer);
    if (received) {
      throw new DomainError(
        'TRANSFER_RECEIVED',
        `La casa ya recibió esta transferencia en ${received.name}.`,
        409,
      );
    }
    if (!transfer.house_income) throw new DomainError('NOT_FOUND', NOT_FOUND_MESSAGE);

    assertIncomeFundingWallet(
      await tx.wallet.findFirst({
        where: { id: walletId, user_id: null, house_id: transfer.house_id },
        select: { type: true },
      }),
    );
    await tx.income.update({
      where: { id: transfer.house_income.id },
      data: { wallet_id: walletId, wallet_credited: true },
    });
    await applyWalletAmountDelta(tx, walletId, Number(transfer.house_income.amount));
  });
}

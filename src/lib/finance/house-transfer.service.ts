import type { Prisma } from '@/generated/prisma/client';
import { formatCalendarDate, parseCalendarDate } from '@/lib/calendar-dates';
import { DomainError } from '@/lib/finance/domain-error';
import { createUserToHouseTransferInTx } from '@/lib/finance/transfer.service';
import { getCalendarFortnightRefForYmd } from '@/lib/fortnight-calendar';
import { resolveOrCreateFortnight } from '@/lib/fortnights';
import prisma from '@/lib/prisma';
import { getAuditActor, runWithAuditActor } from '@/lib/server/audit/audit-context';
import { createUserToHouseTransfer } from '@/lib/transfers';
import type { OwnerContextSuccess } from '@/lib/server/get-owner-context';

export type UserToHouseTransferRequest = {
  /** Personal side; must be the caller. */
  userId: number;
  houseId: number;
  amount: number;
  userWalletId?: number | null;
  houseWalletId?: number | null;
  /** YYYY-MM-DD. Each half goes to the quincena that holds it, created if it does not exist. */
  date?: string;
  /** Without `date`: the quincena of each side, and the transfer is of today. */
  userFortnightId?: number;
  houseFortnightId?: number;
  note?: string | null;
  /** One filled-in form. A second save with it answers the transfer the first one made. */
  submissionId?: string;
};

type TransferCaller = Pick<OwnerContextSuccess, 'userId' | 'ownerType' | 'ownerId'>;

/** The quincenas named by id must belong to their side. */
const assertFortnights = async (input: UserToHouseTransferRequest) => {
  const userFortnight = await prisma.fortnight.findUnique({
    where: { id: input.userFortnightId ?? 0 },
    select: { user_id: true, house_id: true },
  });
  if (
    !userFortnight ||
    userFortnight.user_id !== input.userId ||
    userFortnight.house_id !== null
  ) {
    throw new DomainError(
      'INVALID_USER_FORTNIGHT',
      'Quincena personal inválida para esta transferencia',
    );
  }

  const houseFortnight = await prisma.fortnight.findUnique({
    where: { id: input.houseFortnightId ?? 0 },
    select: { user_id: true, house_id: true },
  });
  if (
    !houseFortnight ||
    houseFortnight.house_id !== input.houseId ||
    houseFortnight.user_id !== null
  ) {
    throw new DomainError(
      'INVALID_HOUSE_FORTNIGHT',
      'Quincena de la casa inválida para esta transferencia',
    );
  }
};

const TRANSFER_HALVES = {
  user_expense: true,
  house_income: true,
} satisfies Prisma.TransferInclude;

/** How long a repeated save is recognised: far more than any retry of an open form. */
const SUBMISSION_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * The transfer this form already made, if it made one. The audit row of a transfer
 * carries the submission as its request id, and outlives an undo.
 */
const findSubmitted = async (
  tx: Prisma.TransactionClient,
  input: UserToHouseTransferRequest,
  date: string,
) => {
  const saved = await tx.auditLog.findFirst({
    where: {
      actor_user_id: input.userId,
      occurred_at: { gte: new Date(Date.now() - SUBMISSION_WINDOW_MS) },
      entity_type: 'Transfer',
      action: 'CREATE',
      request_id: input.submissionId,
    },
    select: { entity_id: true },
  });
  if (!saved) return null;
  const transfer = await tx.transfer.findUnique({
    where: { id: Number(saved.entity_id) },
    include: TRANSFER_HALVES,
  });
  if (!transfer) {
    throw new DomainError(
      'TRANSFER_UNDONE',
      'Esta transferencia ya se guardó y después se deshizo. Cierra y vuelve a abrir para hacer otra.',
      409,
    );
  }
  const isSame =
    Number(transfer.amount) === input.amount &&
    transfer.house_id === input.houseId &&
    transfer.note === (input.note ?? null) &&
    (transfer.user_expense?.wallet_id ?? null) === (input.userWalletId ?? null) &&
    (transfer.house_income?.wallet_id ?? null) === (input.houseWalletId ?? null) &&
    transfer.house_income != null &&
    formatCalendarDate(transfer.house_income.received_at) === date;
  if (!isSame) {
    throw new DomainError(
      'TRANSFER_SAVED',
      'Esta transferencia ya se guardó con otros datos. Búscala en Operaciones para corregirla.',
      409,
    );
  }
  return transfer;
};

/** Both quincenas, both halves and both balances in one transaction. */
const createOnDate = (request: UserToHouseTransferRequest, date: string) => {
  const input = { ...request, amount: Math.round(request.amount * 100) / 100 };
  const { submissionId } = input;
  const save = () =>
    prisma.$transaction(async (tx) => {
      if (submissionId) {
        // Two taps at once run one after the other, so the second one finds the first.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`house-transfer:${submissionId}`}, 0))`;
        const saved = await findSubmitted(tx, input, date);
        if (saved) return saved;
      }
      // Same order as a correction, so the two never wait for each other.
      const walletIds = [input.userWalletId, input.houseWalletId].filter((id) => id != null);
      if (walletIds.length > 0) {
        await tx.$queryRaw`SELECT id FROM "Wallet" WHERE id = ANY(${walletIds}) ORDER BY id FOR UPDATE`;
      }
      const ref = getCalendarFortnightRefForYmd(date);
      const userFortnight = await resolveOrCreateFortnight({
        ownerType: 'user', ownerId: input.userId, ...ref, tx,
      });
      const houseFortnight = await resolveOrCreateFortnight({
        ownerType: 'house', ownerId: input.houseId, ...ref, tx,
      });
      return createUserToHouseTransferInTx(tx, {
        userId: input.userId,
        houseId: input.houseId,
        amount: input.amount,
        userWalletId: input.userWalletId ?? null,
        houseWalletId: input.houseWalletId ?? null,
        userFortnightId: userFortnight.id,
        houseFortnightId: houseFortnight.id,
        note: input.note ?? null,
        date: parseCalendarDate(date),
      });
    });
  const actor = getAuditActor();
  return submissionId && actor
    ? runWithAuditActor({ ...actor, requestId: submissionId }, save)
    : save();
};

/**
 * USER_TO_HOUSE contribution with every ownership rule: only the caller may
 * fund from their personal account, the active context must be one of the two
 * sides, the caller must belong to the house, and fortnights and wallets must
 * belong to their side. Shared by POST /api/transfers and transfer_to_house.
 */
export async function transferUserToHouse(
  caller: TransferCaller,
  input: UserToHouseTransferRequest,
) {
  if (input.userId !== caller.userId) {
    throw new DomainError(
      'TRANSFER_FORBIDDEN',
      'Solo puedes transferir desde tu cuenta personal',
      403,
    );
  }
  if (caller.ownerType === 'user' && input.userId !== caller.ownerId) {
    throw new DomainError(
      'TRANSFER_FORBIDDEN',
      'Solo puedes transferir desde tu cuenta personal',
      403,
    );
  }
  if (caller.ownerType === 'house' && input.houseId !== caller.ownerId) {
    throw new DomainError(
      'HOUSE_CONTEXT_MISMATCH',
      'La casa de la transferencia no coincide con el contexto activo',
    );
  }

  const membership = await prisma.houseMember.findFirst({
    where: { house_id: input.houseId, user_id: input.userId },
    select: { id: true },
  });
  if (!membership) {
    throw new DomainError('NOT_HOUSE_MEMBER', 'No eres miembro de esta casa', 403);
  }

  const user = await prisma.user.findUnique({
    where: { id: input.userId },
    select: { id: true, active: true },
  });
  if (!user?.active) {
    throw new DomainError('USER_NOT_FOUND', 'Usuario no encontrado o inactivo');
  }

  const house = await prisma.house.findUnique({
    where: { id: input.houseId },
    select: { id: true },
  });
  if (!house) {
    throw new DomainError('HOUSE_NOT_FOUND', 'Casa no encontrada');
  }

  if (input.date == null) await assertFortnights(input);

  if (input.userWalletId != null) {
    const wallet = await prisma.wallet.findUnique({
      where: { id: input.userWalletId },
      select: { user_id: true, house_id: true },
    });
    if (!wallet || wallet.user_id !== input.userId || wallet.house_id !== null) {
      throw new DomainError(
        'INVALID_USER_WALLET',
        'Billetera personal inválida para esta transferencia',
      );
    }
  }

  if (input.houseWalletId != null) {
    const wallet = await prisma.wallet.findUnique({
      where: { id: input.houseWalletId },
      select: { user_id: true, house_id: true },
    });
    if (!wallet || wallet.house_id !== input.houseId || wallet.user_id !== null) {
      throw new DomainError(
        'INVALID_HOUSE_WALLET',
        'Billetera de la casa inválida para esta transferencia',
      );
    }
  }

  if (input.date != null) return createOnDate(input, input.date);

  const { userFortnightId, houseFortnightId } = input;
  if (userFortnightId == null || houseFortnightId == null) {
    throw new DomainError('VALIDATION', 'Indica la fecha de la transferencia');
  }
  return createUserToHouseTransfer({
    userId: input.userId,
    houseId: input.houseId,
    amount: input.amount,
    userWalletId: input.userWalletId ?? null,
    houseWalletId: input.houseWalletId ?? null,
    userFortnightId,
    houseFortnightId,
    note: input.note ?? null,
  });
}

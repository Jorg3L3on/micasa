import { Prisma } from '@/generated/prisma/client';

/**
 * Imports and undos of one card run one after the other. Returns the card's debt
 * as it stands once the lock is held.
 */
export const lockCardDebt = async (
  tx: Prisma.TransactionClient,
  cardId: number,
): Promise<number> => {
  const rows = await tx.$queryRaw<Array<{ amount: Prisma.Decimal }>>`
    SELECT amount FROM "Wallet" WHERE id = ${cardId} FOR NO KEY UPDATE`;
  return Number(rows[0]?.amount ?? 0);
};

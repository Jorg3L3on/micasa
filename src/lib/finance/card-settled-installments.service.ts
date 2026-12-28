import { formatCalendarDate } from '@/lib/calendar-dates';
import prisma from '@/lib/prisma';
import type { OwnerFilter } from '@/lib/server/get-owner-context';
import type { SettledInstallmentItem } from '@/types/catalog';

/** Purchases and plans of a card marked as paid off, newest first, so it can be undone. */
export async function listSettledInstallments(
  creditCardId: number,
  ownerFilter: OwnerFilter,
): Promise<SettledInstallmentItem[]> {
  const [purchases, plans] = await Promise.all([
    prisma.expense.findMany({
      where: {
        ...ownerFilter,
        wallet_id: creditCardId,
        installments_settled_at: { not: null },
      },
      select: { id: true, description: true, amount: true, installments_settled_at: true },
    }),
    prisma.creditCardInstallmentPlan.findMany({
      where: {
        ...ownerFilter,
        credit_card_wallet_id: creditCardId,
        payments: { some: { settled_at: { not: null } } },
      },
      select: {
        id: true,
        name: true,
        installment_amount: true,
        payments: {
          where: { settled_at: { not: null } },
          select: { settled_at: true },
          orderBy: { settled_at: 'desc' },
          take: 1,
        },
      },
    }),
  ]);

  return [
    ...purchases.map((row) => ({
      kind: 'purchase' as const,
      id: row.id,
      name: row.description,
      monthlyAmount: Number(row.amount),
      settledOn: formatCalendarDate(row.installments_settled_at!),
    })),
    ...plans.map((row) => ({
      kind: 'plan' as const,
      id: row.id,
      name: row.name,
      monthlyAmount: Number(row.installment_amount),
      settledOn: formatCalendarDate(row.payments[0]!.settled_at!),
    })),
  ].sort((a, b) => b.settledOn.localeCompare(a.settledOn) || b.id - a.id);
}

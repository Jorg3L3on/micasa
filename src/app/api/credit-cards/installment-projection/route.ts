import { NextRequest, NextResponse } from 'next/server';
import { withOwnerContext } from '@/lib/server/with-owner-context';
import prisma from '@/lib/prisma';
import { formatChartAxisMonth } from '@/lib/calendar-dates';
import { latestRegisteredCuotas } from '@/lib/finance/card-statement-cuotas';
import { resolveCreditCardStatementWindow } from '@/lib/finance/credit-card-statement.service';

const labelFromMonthKey = (key: string): string => formatChartAxisMonth(key);

export async function GET(request: NextRequest) {
  try {
    return await withOwnerContext(request, async (context) => {
      const cards = await prisma.wallet.findMany({
        where: {
          ...context.ownerFilter,
          type: { in: ['CREDIT_CARD', 'DEPARTMENT_STORE_CARD'] },
          active: true,
          cutoff_day: { not: null },
          due_day: { not: null },
        },
        select: { id: true, name: true, cutoff_day: true, due_day: true },
      });

      const today = new Date();

      const projectionByCard = await Promise.all(
        cards.map(async (card) => {
          const window = resolveCreditCardStatementWindow(
            today,
            card.cutoff_day!,
            card.due_day!,
          );
          const seYear = window.statementEnd.getUTCFullYear();
          const seMonth = window.statementEnd.getUTCMonth() + 1;

          const installmentPurchases = await prisma.expense.findMany({
            where: {
              ...context.ownerFilter,
              wallet_id: card.id,
              is_paid: true,
              credit_installment_current: { not: null },
              credit_installment_total: { not: null },
            },
            select: {
              amount: true,
              description: true,
              credit_installment_current: true,
              credit_installment_total: true,
              payment_date: true,
              created_at: true,
              installments_settled_at: true,
            },
          });

          const active = latestRegisteredCuotas(installmentPurchases).filter(
            (e) =>
              e.credit_installment_current != null &&
              e.credit_installment_total != null &&
              e.credit_installment_current < e.credit_installment_total,
          );

          const monthlyMap = new Map<string, number>();
          for (const purchase of active) {
            const remaining =
              purchase.credit_installment_total! - purchase.credit_installment_current!;
            // Include the current MSI month (i=0) so active installments are visible immediately.
            for (let i = 0; i <= remaining; i++) {
              const futureDate = new Date(Date.UTC(seYear, seMonth - 1 + i, 1));
              const key = `${futureDate.getUTCFullYear()}-${String(futureDate.getUTCMonth() + 1).padStart(2, '0')}`;
              monthlyMap.set(key, (monthlyMap.get(key) ?? 0) + Number(purchase.amount));
            }
          }

          return { cardId: card.id, cardName: card.name, months: monthlyMap };
        }),
      );

      const allMonths = new Map<
        string,
        { total: number; cards: Array<{ cardId: number; cardName: string; amount: number }> }
      >();

      for (const { cardId, cardName, months } of projectionByCard) {
        for (const [monthKey, amount] of months) {
          if (!allMonths.has(monthKey)) {
            allMonths.set(monthKey, { total: 0, cards: [] });
          }
          const entry = allMonths.get(monthKey)!;
          entry.total += amount;
          entry.cards.push({ cardId, cardName, amount });
        }
      }

      const result = Array.from(allMonths.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([monthKey, { total, cards }]) => ({
          monthKey,
          label: labelFromMonthKey(monthKey),
          total,
          cards,
        }));

      return NextResponse.json(result);
    });
  } catch (error) {
    console.error('Error computing installment projection:', error);
    return NextResponse.json(
      { error: 'No se pudo calcular la proyección de cuotas' },
      { status: 500 },
    );
  }
}

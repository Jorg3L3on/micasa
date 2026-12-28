import { formatCalendarDate, todayCalendarDate } from '@/lib/calendar-dates';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withOwnerContext } from '@/lib/server/with-owner-context';
import prisma from '@/lib/prisma';
import { getCalendarFortnightRefForYmd } from '@/lib/fortnight-calendar';
import { resolveOrCreateFortnight } from '@/lib/fortnights';
import { createExpense } from '@/lib/finance/expense.service';
import { logFinanceEvent } from '@/lib/observability/finance-log';
import { dateStringSchema } from '@/schemas/common.schema';

const bodySchema = z
  .object({
    name: z.string().trim().min(1),
    categoryId: z.number().int().positive(),
    amount: z.number().positive(),
    paymentMethodId: z.number().int().positive().optional().nullable(),
    date: dateStringSchema,
    isPaid: z.boolean(),
    isRecurring: z.boolean(),
    applyToBothFortnights: z.boolean(),
    expenseTemplateId: z.number().int().positive().nullable().optional(),
    applyWalletDelta: z.boolean().optional(),
  })
  .refine(
    (data) => data.paymentMethodId != null && data.paymentMethodId > 0,
    {
      message: 'Selecciona la billetera',
      path: ['paymentMethodId'],
    },
  );

function decimalToNumber(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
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

function toDateStr(value: Date | string | null | undefined): string {
  if (!value) return '';
  const d = value instanceof Date ? value : new Date(value);
  return formatCalendarDate(d);
}

export async function POST(request: NextRequest) {
  try {
    return await withOwnerContext(request, async (context) => {
      const { ownerFilter, ownerType, ownerId } = context;

      const body = await request.json();
      const data = bodySchema.parse(body);

      const category = await prisma.category.findFirst({
        where: { id: data.categoryId, kind: 'EXPENSE', ...ownerFilter },
      });
      if (!category) {
        return NextResponse.json(
          { error: 'Categoría no encontrada' },
          { status: 404 },
        );
      }

      const walletId =
        data.paymentMethodId != null && data.paymentMethodId > 0
          ? data.paymentMethodId
          : null;

      if (walletId != null) {
        const wallet = await prisma.wallet.findFirst({
          where: { id: walletId, ...ownerFilter },
          select: { id: true },
        });
        if (!wallet) {
          return NextResponse.json(
            { error: 'Billetera no encontrada' },
            { status: 404 },
          );
        }
      }

      const { year, month, period } = getCalendarFortnightRefForYmd(data.date);

      const fortnight = await resolveOrCreateFortnight({
        ownerType,
        ownerId,
        year,
        month,
        period,
      });

      const created = await createExpense({
        fortnightId: fortnight.id,
        categoryId: data.categoryId,
        description: data.name,
        amount: data.amount,
        isPaid: data.isPaid,
        paymentDate: data.date,
        expenseTemplateId: data.expenseTemplateId ?? null,
        walletId,
        applyWalletDelta: data.applyWalletDelta,
      });

      if (data.isRecurring && data.applyToBothFortnights) {
        const otherPeriod = period === 'FIRST' ? 'SECOND' : 'FIRST';
        const otherFortnight = await resolveOrCreateFortnight({
          ownerType,
          ownerId,
          year,
          month,
          period: otherPeriod,
        });
        try {
          await createExpense({
            fortnightId: otherFortnight.id,
            categoryId: data.categoryId,
            description: data.name,
            amount: data.amount,
            isPaid: false,
            paymentDate: null,
            expenseTemplateId: data.expenseTemplateId ?? null,
            walletId,
          });
        } catch (err) {
          logFinanceEvent(
            'warn',
            'finance.api.client_error',
            {
              route: 'POST /api/expenses',
              error: err instanceof Error ? err.message : String(err),
              context: 'applyToBothFortnights',
            },
            request,
          );
        }
      }

      return NextResponse.json(
        {
          id: created.id,
          description: created.description,
          amount: decimalToNumber(created.amount),
          date: toDateStr(created.payment_date),
          category: created.category ?? null,
          categoryIcon: created.categoryIcon ?? null,
          paymentMethod: created.paymentMethod ?? null,
          walletType: null,
          isPaid: data.isPaid,
          isRecurring: data.expenseTemplateId != null,
          creditInstallmentCurrent: null,
          creditInstallmentTotal: null,
          categoryId: data.categoryId,
          walletId,
        },
        { status: 201 },
      );
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { error: 'Error de validación', details: error.issues },
        { status: 400 },
      );
    }
    if (
      error &&
      typeof error === 'object' &&
      'code' in error &&
      ((error as { code: string }).code === 'CREDIT_LIMIT_EXCEEDED' ||
        (error as { code: string }).code === 'INSUFFICIENT_WALLET_BALANCE')
    ) {
      return NextResponse.json(
        { error: error instanceof Error ? error.message : 'Gasto no válido' },
        { status: 400 },
      );
    }
    console.error('Error creating expense from feed:', error);
    return NextResponse.json(
      { error: 'No se pudo crear el gasto' },
      { status: 500 },
    );
  }
}

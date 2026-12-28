import { NextResponse } from 'next/server';
import { z } from 'zod';
import { CategoryServiceError } from '@/lib/finance/category.service';
import { DomainError } from '@/lib/finance/domain-error';
import {
  editIncomeForOwner,
  getIncomeDetailForOwner,
  IncomeServiceError,
} from '@/lib/finance/income.service';
import { withOwnerContext } from '@/lib/server/with-owner-context';
import { editIncomeSchema } from '@/schemas/income.schema';

type RouteParams = { params: Promise<{ id: string }> };

const idSchema = z.coerce.number().int().positive();

const errorResponse = (error: unknown, fallback: string) => {
  if (
    error instanceof DomainError ||
    error instanceof IncomeServiceError ||
    error instanceof CategoryServiceError
  ) {
    return NextResponse.json({ error: error.message }, { status: error.status });
  }
  if (error instanceof z.ZodError) {
    return NextResponse.json(
      { error: 'Revisa los datos del ingreso.', details: error.issues },
      { status: 400 },
    );
  }
  console.error(fallback, error);
  return NextResponse.json({ error: fallback }, { status: 500 });
};

export async function GET(request: Request, { params }: RouteParams) {
  try {
    return await withOwnerContext(request, async ({ ownerFilter }) => {
      const id = idSchema.parse((await params).id);
      return NextResponse.json(await getIncomeDetailForOwner(id, ownerFilter));
    });
  } catch (error) {
    return errorResponse(error, 'No se pudo cargar el ingreso.');
  }
}

/** Partial edit. Never credits a planned income: that is PUT /api/incomes (Recibir quincena). */
export async function PATCH(request: Request, { params }: RouteParams) {
  try {
    return await withOwnerContext(request, async ({ ownerFilter }) => {
      const id = idSchema.parse((await params).id);
      const data = editIncomeSchema.parse(await request.json());
      const income = await editIncomeForOwner({
        id,
        ownerFilter,
        source: data.source,
        amount: data.amount,
        receivedAt: data.received_at,
        walletId: data.wallet_id,
        categoryId: data.category_id,
      });
      return NextResponse.json({ id: income.id, fortnight_id: income.fortnight_id });
    });
  } catch (error) {
    return errorResponse(error, 'No se pudo actualizar el ingreso.');
  }
}

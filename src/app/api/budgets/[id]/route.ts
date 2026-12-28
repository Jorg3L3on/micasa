import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withOwnerContext } from '@/lib/server/with-owner-context';
import { deleteBudget, updateBudget } from '@/lib/finance/budget.service';
import { updateBudgetSchema } from '@/schemas/budget.schema';

type ErrorWithCode = Error & { code?: string };

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    return await withOwnerContext(request, async (context) => {
      const { ownerFilter } = context;

      const { id: idParam } = await params;
      const id = Number(idParam);
      if (isNaN(id)) {
        return NextResponse.json({ error: 'ID inválido' }, { status: 400 });
      }

      const body = await request.json();
      const data = updateBudgetSchema.parse(body);
      const budget = await updateBudget(id, ownerFilter, data);
      return NextResponse.json(budget, { status: 200 });
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: 'Error de validación', details: error.issues }, { status: 400 });
    }
    if (
      error &&
      typeof error === 'object' &&
      'code' in error &&
      [
        'P2025',
        'ALLOC_EXCEEDS_BUDGET',
        'ALLOC_NOT_EQUAL_BUDGET',
        'EMPTY_ALLOCATION',
        'CURRENT_FORTNIGHT_NOT_FOUND',
        'OWNER_MISMATCH_WALLET',
        'OWNER_MISMATCH_CATEGORY',
        'ALLOCATION_OVERLAP',
      ].includes(
        (error as ErrorWithCode).code ?? '',
      )
    ) {
      const status = (error as ErrorWithCode).code === 'P2025' ? 404 : 422;
      return NextResponse.json({ error: (error as ErrorWithCode).message }, { status });
    }
    console.error('Error updating budget:', error);
    return NextResponse.json({ error: 'No se pudo actualizar el presupuesto' }, { status: 500 });
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    return await withOwnerContext(request, async (context) => {
      const { ownerFilter } = context;

      const { id: idParam } = await params;
      const id = Number(idParam);
      if (isNaN(id)) {
        return NextResponse.json({ error: 'ID inválido' }, { status: 400 });
      }

      await deleteBudget(id, ownerFilter);
      return NextResponse.json({ message: 'Budget deactivated successfully' }, { status: 200 });
    });
  } catch (error) {
    if (
      error &&
      typeof error === 'object' &&
      'code' in error &&
      (error as ErrorWithCode).code === 'P2025'
    ) {
      return NextResponse.json({ error: 'Presupuesto no encontrado' }, { status: 404 });
    }
    console.error('Error deactivating budget:', error);
    return NextResponse.json({ error: 'No se pudo desactivar el presupuesto' }, { status: 500 });
  }
}

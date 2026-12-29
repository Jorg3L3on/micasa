import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withOwnerContext } from '@/lib/server/with-owner-context';
import { updateBudgetAllocations } from '@/lib/finance/budget.service';
import { updateBudgetAllocationsSchema } from '@/schemas/budget.schema';

type ErrorWithCode = Error & { code?: string };

export async function PUT(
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
      const { allocations } = updateBudgetAllocationsSchema.parse(body);

      const budget = await updateBudgetAllocations(id, ownerFilter, allocations);
      return NextResponse.json(budget, { status: 200 });
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: 'Error de validación', details: error.issues }, { status: 400 });
    }
    if (error && typeof error === 'object' && 'code' in error) {
      const errorWithCode = error as ErrorWithCode;
      const code = errorWithCode.code;
      if (code === 'P2025') {
        return NextResponse.json({ error: 'Presupuesto no encontrado' }, { status: 404 });
      }
      if (
        code === 'ALLOC_EXCEEDS_BUDGET' ||
        code === 'ALLOC_NOT_EQUAL_BUDGET' ||
        code === 'EMPTY_ALLOCATION' ||
        code === 'OWNER_MISMATCH_WALLET' ||
        code === 'OWNER_MISMATCH_CATEGORY' ||
        code === 'ALLOCATION_OVERLAP'
      ) {
        return NextResponse.json({ error: errorWithCode.message }, { status: 422 });
      }
    }
    console.error('Error updating budget allocations:', error);
    return NextResponse.json({ error: 'No se pudieron guardar las asignaciones' }, { status: 500 });
  }
}

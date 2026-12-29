import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withOwnerContext } from '@/lib/server/with-owner-context';
import { setBudgetActive } from '@/lib/finance/budget.service';
import { setBudgetActiveSchema } from '@/schemas/budget.schema';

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
      const { active, effective_date } = setBudgetActiveSchema.parse(body);
      const budget = await setBudgetActive(id, ownerFilter, active, effective_date);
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
      ['P2025', 'CURRENT_FORTNIGHT_NOT_FOUND'].includes((error as ErrorWithCode).code ?? '')
    ) {
      const code = (error as ErrorWithCode).code;
      const status = code === 'P2025' ? 404 : 422;
      return NextResponse.json({ error: (error as ErrorWithCode).message }, { status });
    }
    console.error('Error updating budget active state:', error);
    return NextResponse.json({ error: 'No se pudo actualizar el presupuesto' }, { status: 500 });
  }
}

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withOwnerContext } from '@/lib/server/with-owner-context';
import { createBudget } from '@/lib/finance/budget.service';
import { listActivePeriods } from '@/lib/finance/budget-period-list.service';
import { createBudgetSchema } from '@/schemas/budget.schema';

type ErrorWithCode = Error & { code?: string };

export async function GET(request: NextRequest) {
  try {
    return await withOwnerContext(request, async (context) => {
      const { ownerFilter } = context;

      const periods = await listActivePeriods(ownerFilter, new Date());
      return NextResponse.json(periods, { status: 200 });
    });
  } catch (error) {
    console.error('Error fetching active budget periods:', error);
    return NextResponse.json({ error: 'No se pudieron cargar los presupuestos' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    return await withOwnerContext(request, async (context) => {
      const { ownerType, ownerId } = context;

      const body = await request.json();
      const data = createBudgetSchema.parse(body);
      const budget = await createBudget(ownerType, ownerId, data);
      return NextResponse.json(budget, { status: 201 });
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
      return NextResponse.json(
        { error: (error as ErrorWithCode).message },
        { status: 422 },
      );
    }
    console.error('Error creating budget:', error);
    return NextResponse.json({ error: 'No se pudo crear el presupuesto' }, { status: 500 });
  }
}

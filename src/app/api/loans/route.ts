import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withOwnerContext } from '@/lib/server/with-owner-context';
import { reportApiError } from '@/lib/observability/report-error';
import {
  createLoanForOwner,
  listLoansByOwner,
} from '@/lib/finance/loan.service';
import { createLoanSchema } from '@/schemas/loan.schema';
import { DomainError } from '@/lib/finance/domain-error';

export async function GET(request: NextRequest) {
  const route = 'GET /api/loans';
  let owner:
    | { userId: number; ownerType: 'user' | 'house'; ownerId: number }
    | undefined;
  try {
    return await withOwnerContext(request, async (context) => {
      owner = {
        userId: context.userId,
        ownerType: context.ownerType,
        ownerId: context.ownerId,
      };

      const loans = await listLoansByOwner(context.ownerFilter);
      return NextResponse.json(loans, { status: 200 });
    });
  } catch (error) {
    console.error('Error fetching loans:', error);
    reportApiError(error, { route, status: 500, owner });
    return NextResponse.json(
      { error: 'Error al obtener los préstamos' },
      { status: 500 },
    );
  }
}

export async function POST(request: NextRequest) {
  const route = 'POST /api/loans';
  let owner:
    | { userId: number; ownerType: 'user' | 'house'; ownerId: number }
    | undefined;
  try {
    return await withOwnerContext(request, async (context) => {
      owner = {
        userId: context.userId,
        ownerType: context.ownerType,
        ownerId: context.ownerId,
      };
      const body = await request.json();
      const input = createLoanSchema.parse(body);
      const loan = await createLoanForOwner(
        context.ownerType,
        context.ownerId,
        context.ownerFilter,
        input,
      );

      return NextResponse.json(loan, { status: 201 });
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { error: 'Error de validación', details: error.issues },
        { status: 400 },
      );
    }
    const message =
      error instanceof DomainError ? error.message : 'Error al crear el préstamo';
    console.error('Error creating loan:', error);
    // Unexpected failures historically returned 400; still report them.
    reportApiError(error, { route, owner });
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

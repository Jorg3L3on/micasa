import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withOwnerContext } from '@/lib/server/with-owner-context';
import { reportApiError } from '@/lib/observability/report-error';
import { mergeLendersForOwner } from '@/lib/finance/lender.service';
import { mergeLenderSchema } from '@/schemas/lender.schema';
import { DomainError } from '@/lib/finance/domain-error';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const route = 'POST /api/lenders/[id]/merge';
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
      const { id } = await params;
      const lenderId = Number(id);
      if (!Number.isInteger(lenderId) || lenderId <= 0) {
        return NextResponse.json(
          { error: 'El id del prestamista es inválido' },
          { status: 400 },
        );
      }

      const body = await request.json();
      const input = mergeLenderSchema.parse(body);
      const lender = await mergeLendersForOwner(
        lenderId,
        context.ownerFilter,
        input,
      );
      return NextResponse.json(lender, { status: 200 });
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { error: 'Error de validación', details: error.issues },
        { status: 400 },
      );
    }
    const message =
      error instanceof DomainError
        ? error.message
        : 'Error al fusionar prestamistas';
    const notFound = message === 'Prestamista no encontrado';
    console.error('Error merging lenders:', error);
    reportApiError(error, { route, owner, status: notFound ? 404 : 400 });
    return NextResponse.json(
      { error: message },
      { status: notFound ? 404 : 400 },
    );
  }
}

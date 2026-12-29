import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withOwnerContext } from '@/lib/server/with-owner-context';
import { reportApiError } from '@/lib/observability/report-error';
import { splitLenderForOwner } from '@/lib/finance/lender.service';
import { splitLenderSchema } from '@/schemas/lender.schema';
import { DomainError } from '@/lib/finance/domain-error';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const route = 'POST /api/lenders/[id]/split';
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
      const input = splitLenderSchema.parse(body);
      const lender = await splitLenderForOwner(
        lenderId,
        context.ownerType,
        context.ownerId,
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
        : 'Error al separar el prestamista';
    const notFound = message === 'Prestamista no encontrado';
    console.error('Error splitting lender:', error);
    reportApiError(error, { route, owner, status: notFound ? 404 : 400 });
    return NextResponse.json(
      { error: message },
      { status: notFound ? 404 : 400 },
    );
  }
}

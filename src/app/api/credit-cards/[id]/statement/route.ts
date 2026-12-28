import { parseCalendarDate } from '@/lib/calendar-dates';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withOwnerContext } from '@/lib/server/with-owner-context';
import {
  creditCardStatementQuerySchema,
} from '@/schemas/credit-card.schema';
import { getCreditCardStatementByOwner } from '@/lib/finance/credit-card-statement.service';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    return await withOwnerContext(request, async (context) => {
      const { id } = await params;
      const creditCardId = Number(id);

      if (!id || Number.isNaN(creditCardId)) {
        return NextResponse.json(
          { error: 'Se requiere un id válido' },
          { status: 400 },
        );
      }

      const { searchParams } = new URL(request.url);
      const query = creditCardStatementQuerySchema.parse({
        asOf: searchParams.get('asOf') ?? undefined,
      });

      const statement = await getCreditCardStatementByOwner(
        creditCardId,
        context.ownerFilter,
        query.asOf ? parseCalendarDate(query.asOf) : undefined,
      );

      return NextResponse.json(statement, { status: 200 });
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
      error.code === 'P2025'
    ) {
      return NextResponse.json({ error: 'No encontramos esta tarjeta' }, { status: 404 });
    }

    if (
      error &&
      typeof error === 'object' &&
      'code' in error &&
      error.code === 'INVALID_CREDIT_CARD'
    ) {
      return NextResponse.json(
        { error: 'La billetera no está configurada como tarjeta de crédito' },
        { status: 400 },
      );
    }

    console.error('Error fetching credit card statement:', error);
    return NextResponse.json(
      { error: 'No se pudo cargar el estado de cuenta' },
      { status: 500 },
    );
  }
}

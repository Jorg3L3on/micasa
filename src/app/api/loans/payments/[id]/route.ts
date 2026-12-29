import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { updateLoanPaymentForOwner } from '@/lib/finance/loan.service';
import { reportApiError } from '@/lib/observability/report-error';
import { withOwnerContext } from '@/lib/server/with-owner-context';
import { updateLoanPaymentSchema } from '@/schemas/loan.schema';
import { DomainError } from '@/lib/finance/domain-error';

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const route = 'PATCH /api/loans/payments/[id]';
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
      const paymentId = Number(id);
      if (!Number.isInteger(paymentId) || paymentId <= 0) {
        return NextResponse.json(
          { error: 'El id del pago es inválido' },
          { status: 400 },
        );
      }

      const body = await request.json();
      const input = updateLoanPaymentSchema.parse(body);
      const payment = await updateLoanPaymentForOwner(
        paymentId,
        context.ownerFilter,
        input,
      );

      return NextResponse.json(payment, { status: 200 });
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
        : 'Error al actualizar el pago del préstamo';
    if (
      message === 'Pago de préstamo no encontrado' ||
      message === 'Préstamo no encontrado'
    ) {
      return NextResponse.json({ error: message }, { status: 404 });
    }
    console.error('Error updating loan payment:', error);
    reportApiError(error, { route, owner });
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

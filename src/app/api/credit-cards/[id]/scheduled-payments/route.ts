import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withOwnerContext } from '@/lib/server/with-owner-context';
import {
  createScheduledPayment,
  listScheduledPaymentsForCard,
} from '@/lib/finance/credit-card-scheduled-payment.service';
import { createCreditCardScheduledPaymentSchema } from '@/schemas/credit-card-scheduled-payment.schema';

type RouteParams = { params: Promise<{ id: string }> };

const parseWalletId = async (params: RouteParams['params']) => {
  const { id } = await params;
  const walletId = Number(id);
  if (!id || !Number.isFinite(walletId) || walletId <= 0) {
    return null;
  }
  return walletId;
};

export async function GET(_request: NextRequest, { params }: RouteParams) {
  try {
    return await withOwnerContext(_request, async (context) => {
      const walletId = await parseWalletId(params);
      if (walletId == null) {
        return NextResponse.json(
          { error: 'ID inválido' },
          { status: 400 },
        );
      }

      const items = await listScheduledPaymentsForCard(
        walletId,
        context.ownerFilter,
      );
      return NextResponse.json({ items }, { status: 200 });
    });
  } catch (error) {
    console.error('Error listing scheduled card payments:', error);
    return NextResponse.json(
      { error: 'No se pudieron cargar los pagos programados' },
      { status: 500 },
    );
  }
}

export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    return await withOwnerContext(request, async (context) => {
      const walletId = await parseWalletId(params);
      if (walletId == null) {
        return NextResponse.json(
          { error: 'ID inválido' },
          { status: 400 },
        );
      }

      const body = await request.json();
      const validated = createCreditCardScheduledPaymentSchema.parse(body);
      const item = await createScheduledPayment(
        walletId,
        context.ownerFilter,
        validated,
      );

      return NextResponse.json(item, { status: 201 });
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { error: 'Error de validación', details: error.issues },
        { status: 400 },
      );
    }

    const code = (error as { code?: string }).code;
    if (code === 'WALLET_NOT_FOUND') {
      return NextResponse.json({ error: (error as Error).message }, { status: 404 });
    }

    console.error('Error creating scheduled card payment:', error);
    return NextResponse.json(
      { error: 'No se pudo crear el pago programado' },
      { status: 500 },
    );
  }
}

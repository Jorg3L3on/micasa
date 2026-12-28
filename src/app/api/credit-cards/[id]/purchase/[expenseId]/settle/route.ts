import { NextRequest, NextResponse } from 'next/server';
import { withOwnerContext } from '@/lib/server/with-owner-context';
import {
  settleInstallmentPurchase,
  undoSettleInstallmentPurchase,
} from '@/lib/finance/credit-card.service';

type RouteParams = { params: Promise<{ id: string; expenseId: string }> };

export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    return await withOwnerContext(request, async (context) => {
      const { id, expenseId } = await params;
      const cardId = Number(id);
      const itemId = Number(expenseId);
      if (!Number.isInteger(cardId) || !Number.isInteger(itemId) || cardId <= 0 || itemId <= 0) {
        return NextResponse.json({ error: 'Se requiere un id válido' }, { status: 400 });
      }
      return NextResponse.json(await settleInstallmentPurchase(cardId, context.ownerFilter, itemId));
    });
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code === 'P2025' || code === 'NOT_FOUND') {
      return NextResponse.json({ error: (error as Error).message }, { status: 404 });
    }
    console.error('Error in settleInstallmentPurchase:', error);
    return NextResponse.json({ error: 'No se pudo marcar la compra como pagada' }, { status: 500 });
  }
}

/** Undo: its cuotas are asked for again. */
export async function DELETE(request: NextRequest, { params }: RouteParams) {
  try {
    return await withOwnerContext(request, async (context) => {
      const { id, expenseId } = await params;
      const cardId = Number(id);
      const itemId = Number(expenseId);
      if (!Number.isInteger(cardId) || !Number.isInteger(itemId) || cardId <= 0 || itemId <= 0) {
        return NextResponse.json({ error: 'Se requiere un id válido' }, { status: 400 });
      }
      return NextResponse.json(await undoSettleInstallmentPurchase(cardId, context.ownerFilter, itemId));
    });
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code === 'P2025' || code === 'NOT_FOUND') {
      return NextResponse.json({ error: (error as Error).message }, { status: 404 });
    }
    console.error('Error in undoSettleInstallmentPurchase:', error);
    return NextResponse.json({ error: 'No se pudieron reabrir las cuotas de la compra' }, { status: 500 });
  }
}

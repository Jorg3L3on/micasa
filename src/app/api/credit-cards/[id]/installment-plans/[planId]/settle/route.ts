import { NextRequest, NextResponse } from 'next/server';
import { withOwnerContext } from '@/lib/server/with-owner-context';
import {
  settleInstallmentPlan,
  undoSettleInstallmentPlan,
} from '@/lib/finance/credit-card-installment-plan.service';

type RouteParams = { params: Promise<{ id: string; planId: string }> };

export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    return await withOwnerContext(request, async (context) => {
      const { id, planId } = await params;
      const cardId = Number(id);
      const itemId = Number(planId);
      if (!Number.isInteger(cardId) || !Number.isInteger(itemId) || cardId <= 0 || itemId <= 0) {
        return NextResponse.json({ error: 'Se requiere un id válido' }, { status: 400 });
      }
      return NextResponse.json(await settleInstallmentPlan(itemId, cardId, context.ownerFilter));
    });
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code === 'P2025' || code === 'NOT_FOUND') {
      return NextResponse.json({ error: (error as Error).message }, { status: 404 });
    }
    console.error('Error in settleInstallmentPlan:', error);
    return NextResponse.json({ error: 'No se pudo marcar el plan como pagado' }, { status: 500 });
  }
}

/** Undo: its cuotas are asked for again. */
export async function DELETE(request: NextRequest, { params }: RouteParams) {
  try {
    return await withOwnerContext(request, async (context) => {
      const { id, planId } = await params;
      const cardId = Number(id);
      const itemId = Number(planId);
      if (!Number.isInteger(cardId) || !Number.isInteger(itemId) || cardId <= 0 || itemId <= 0) {
        return NextResponse.json({ error: 'Se requiere un id válido' }, { status: 400 });
      }
      return NextResponse.json(await undoSettleInstallmentPlan(itemId, cardId, context.ownerFilter));
    });
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code === 'P2025' || code === 'NOT_FOUND') {
      return NextResponse.json({ error: (error as Error).message }, { status: 404 });
    }
    console.error('Error in undoSettleInstallmentPlan:', error);
    return NextResponse.json({ error: 'No se pudieron reabrir las cuotas del plan' }, { status: 500 });
  }
}

import { NextRequest, NextResponse } from 'next/server';
import { withOwnerContext } from '@/lib/server/with-owner-context';
import { listSettledInstallments } from '@/lib/finance/card-settled-installments.service';

type RouteParams = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, { params }: RouteParams) {
  try {
    return await withOwnerContext(request, async (context) => {
      const cardId = Number((await params).id);
      if (!Number.isInteger(cardId) || cardId <= 0) {
        return NextResponse.json({ error: 'Se requiere un id válido' }, { status: 400 });
      }
      return NextResponse.json({ items: await listSettledInstallments(cardId, context.ownerFilter) });
    });
  } catch (error) {
    console.error('Error in listSettledInstallments:', error);
    return NextResponse.json({ error: 'No se pudieron cargar las compras terminadas' }, { status: 500 });
  }
}

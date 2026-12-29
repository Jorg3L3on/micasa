import { NextResponse } from 'next/server';
import {
  correctHouseTransfer,
  getHouseTransferDetail,
  undoHouseTransfer,
} from '@/lib/finance/house-transfer-changes.service';
import {
  houseTransferErrorResponse,
  transferIdSchema,
} from '@/lib/server/house-transfer-response';
import { withOwnerContext } from '@/lib/server/with-owner-context';
import {
  correctHouseTransferSchema,
  transferVersionSchema,
} from '@/schemas/house-transfer.schema';

type RouteParams = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: RouteParams) {
  try {
    return await withOwnerContext(request, async (context) => {
      const id = transferIdSchema.parse((await params).id);
      return NextResponse.json(await getHouseTransferDetail(id, context));
    });
  } catch (error) {
    return houseTransferErrorResponse(error, 'No se pudo cargar la transferencia.');
  }
}

/** Corrects amount, date, note or wallets on both halves at once. */
export async function PATCH(request: Request, { params }: RouteParams) {
  try {
    return await withOwnerContext(request, async (context) => {
      const id = transferIdSchema.parse((await params).id);
      const data = correctHouseTransferSchema.parse(await request.json());
      await correctHouseTransfer(id, context, data);
      return NextResponse.json({ id });
    });
  } catch (error) {
    return houseTransferErrorResponse(error, 'No se pudo corregir la transferencia.');
  }
}

/** Undoes the transfer. `version` is the one the confirmation showed. */
export async function DELETE(request: Request, { params }: RouteParams) {
  try {
    return await withOwnerContext(request, async (context) => {
      const id = transferIdSchema.parse((await params).id);
      const version = transferVersionSchema.parse(new URL(request.url).searchParams.get('version'));
      await undoHouseTransfer(id, context, version);
      return NextResponse.json({ id });
    });
  } catch (error) {
    return houseTransferErrorResponse(error, 'No se pudo deshacer la transferencia.');
  }
}

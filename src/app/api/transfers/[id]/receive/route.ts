import { NextResponse } from 'next/server';
import { receiveHouseTransfer } from '@/lib/finance/house-transfer-changes.service';
import {
  houseTransferErrorResponse,
  transferIdSchema,
} from '@/lib/server/house-transfer-response';
import { withOwnerContext } from '@/lib/server/with-owner-context';
import { receiveHouseTransferSchema } from '@/schemas/house-transfer.schema';

type RouteParams = { params: Promise<{ id: string }> };

/** Credits a transfer saved without a house wallet to the chosen one, once. */
export async function POST(request: Request, { params }: RouteParams) {
  try {
    return await withOwnerContext(request, async (context) => {
      const id = transferIdSchema.parse((await params).id);
      const { wallet_id } = receiveHouseTransferSchema.parse(await request.json());
      await receiveHouseTransfer(id, context, wallet_id);
      return NextResponse.json({ id });
    });
  } catch (error) {
    return houseTransferErrorResponse(error, 'No se pudo recibir la transferencia.');
  }
}

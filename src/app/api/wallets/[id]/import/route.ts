import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withOwnerContext } from '@/lib/server/with-owner-context';
import prisma from '@/lib/prisma';
import { importWalletMovements } from '@/lib/finance/wallet-import.service';

const bodySchema = z.object({
  csv: z.string().min(1),
});

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    return await withOwnerContext(request, async (context) => {
      const { ownerFilter, ownerType, ownerId } = context;

      const { id } = await params;
      const walletId = Number(id);
      if (!Number.isFinite(walletId) || walletId <= 0) {
        return NextResponse.json(
          { error: 'Invalid wallet id' },
          { status: 400 },
        );
      }

      const wallet = await prisma.wallet.findFirst({
        where: { id: walletId, ...ownerFilter },
      });
      if (!wallet) {
        return NextResponse.json(
          { error: 'Wallet not found' },
          { status: 404 },
        );
      }
      if (wallet.type !== 'CASH' && wallet.type !== 'DEBIT_CARD') {
        return NextResponse.json(
          {
            error:
              'La importación CSV solo aplica a efectivo y tarjetas de débito.',
          },
          { status: 400 },
        );
      }

      const body = await request.json();
      const { csv } = bodySchema.parse(body);

      const result = await importWalletMovements({
        walletId,
        ownerType,
        ownerId,
        ownerFilter,
        csv,
      });
      return NextResponse.json(result, { status: 200 });
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { error: 'Validation error', details: error.issues },
        { status: 400 },
      );
    }
    console.error('Error importing wallet CSV:', error);
    return NextResponse.json(
      { error: 'Failed to import wallet CSV' },
      { status: 500 },
    );
  }
}

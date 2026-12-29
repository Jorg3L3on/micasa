import { NextRequest, NextResponse } from 'next/server';
import {
  listTransactionsPage,
  loadTransactionsFirstPage,
} from '@/lib/finance/transactions-page.service';
import { withOwnerContext } from '@/lib/server/with-owner-context';
import { transactionsPageQuerySchema } from '@/schemas/transactions-page.schema';

/** One chunk of paid history for /transactions, filtered and sorted in the database. */
export async function GET(request: NextRequest) {
  try {
    return await withOwnerContext(request, async ({ ownerFilter }) => {
      const parsed = transactionsPageQuerySchema.safeParse(
        Object.fromEntries(new URL(request.url).searchParams),
      );
      if (!parsed.success) {
        return NextResponse.json(
          { error: 'Error de validación', details: parsed.error.issues },
          { status: 400 },
        );
      }
      const load = parsed.data.options
        ? loadTransactionsFirstPage
        : listTransactionsPage;
      return NextResponse.json(await load(ownerFilter, parsed.data));
    });
  } catch (error) {
    console.error('Error fetching transactions page:', error);
    return NextResponse.json(
      { error: 'No se pudieron cargar los movimientos' },
      { status: 500 },
    );
  }
}

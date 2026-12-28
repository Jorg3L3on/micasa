import { NextRequest, NextResponse } from 'next/server';
import { withOwnerContext } from '@/lib/server/with-owner-context';
import { reportApiError } from '@/lib/observability/report-error';
import prisma from '@/lib/prisma';

export const runtime = 'nodejs';

const creditCardWalletTypes = ['CREDIT_CARD', 'DEPARTMENT_STORE_CARD'] as const;

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const route = 'GET /api/credit-cards/[id]/statement-imports';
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
      const walletId = Number(id);
      if (!id || Number.isNaN(walletId)) {
        return NextResponse.json({ error: 'Se requiere un id válido' }, { status: 400 });
      }

      const card = await prisma.wallet.findFirst({
        where: {
          id: walletId,
          ...context.ownerFilter,
          type: { in: [...creditCardWalletTypes] },
        },
        select: { id: true },
      });
      if (!card) {
        return NextResponse.json({ error: 'Tarjeta no encontrada' }, { status: 404 });
      }

      const rows = await prisma.creditCardStatementImport.findMany({
        where: { wallet_id: walletId },
        orderBy: { created_at: 'desc' },
        select: {
          id: true,
          provider: true,
          created_at: true,
          period_start: true,
          period_end: true,
          account_number: true,
          statement_issue_date: true,
          payment_due_date: true,
          total_due: true,
          minimum_payment: true,
          file_name: true,
          parse_warnings: true,
          debt_adjustment: true,
          debt_synced: true,
          _count: { select: { expenses: true } },
        },
      });

      const payload = rows.map((r) => ({
        id: r.id,
        provider: r.provider,
        created_at: r.created_at.toISOString(),
        period_start: r.period_start?.toISOString() ?? null,
        period_end: r.period_end?.toISOString() ?? null,
        account_number: r.account_number,
        statement_issue_date: r.statement_issue_date?.toISOString() ?? null,
        payment_due_date: r.payment_due_date?.toISOString() ?? null,
        total_due: r.total_due != null ? Number(r.total_due) : null,
        minimum_payment: r.minimum_payment != null ? Number(r.minimum_payment) : null,
        file_name: r.file_name,
        has_file: r.file_name != null,
        expense_count: r._count.expenses,
        debt_recorded: r.debt_adjustment != null,
        debt_synced: r.debt_synced,
        parse_warnings: r.parse_warnings,
      }));

      return NextResponse.json(payload, { status: 200 });
    });
  } catch (error) {
    console.error('statement-imports GET', error);
    reportApiError(error, { route, status: 500, owner });
    return NextResponse.json(
      { error: 'No se pudieron cargar las importaciones' },
      { status: 500 },
    );
  }
}

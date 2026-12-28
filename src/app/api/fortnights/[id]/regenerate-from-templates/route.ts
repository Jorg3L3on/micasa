import { NextRequest, NextResponse } from 'next/server';
import { withOwnerContext } from '@/lib/server/with-owner-context';
import { DomainError } from '@/lib/finance/domain-error';
import { regenerateFortnightFromTemplatesForOwner } from '@/lib/finance/fortnight.service';
import { setAuditLabel } from '@/lib/server/audit/audit-context';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    return await withOwnerContext(request, async (context) => {
      setAuditLabel('Regenerar quincena desde plantillas');

      const { id } = await params;

      if (!id || Number.isNaN(Number(id))) {
        return NextResponse.json(
          { error: 'Valid id parameter is required' },
          { status: 400 },
        );
      }

      const result = await regenerateFortnightFromTemplatesForOwner(
        Number(id),
        context.ownerFilter,
      );

      return NextResponse.json(
        {
          message: result.message,
          fortnightId: result.fortnight_id,
          expensesCreated: result.expenses_created,
          incomeCreated: result.income_created,
        },
        { status: 200 },
      );
    });
  } catch (error) {
    if (error instanceof DomainError) {
      return NextResponse.json(
        { error: error.message },
        { status: error.status },
      );
    }
    console.error('Error regenerating fortnight from templates:', error);
    return NextResponse.json(
      { error: 'Failed to regenerate fortnight from templates' },
      { status: 500 },
    );
  }
}

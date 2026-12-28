import { NextResponse } from 'next/server';
import { z } from 'zod';
import { DomainError } from '@/lib/finance/domain-error';
import { IncomeServiceError } from '@/lib/finance/income.service';

export const transferIdSchema = z.coerce.number().int().positive();

export const houseTransferErrorResponse = (error: unknown, fallback: string) => {
  if (error instanceof DomainError || error instanceof IncomeServiceError) {
    return NextResponse.json({ error: error.message }, { status: error.status });
  }
  if (error instanceof z.ZodError) {
    return NextResponse.json(
      { error: 'Revisa los datos de la transferencia.', details: error.issues },
      { status: 400 },
    );
  }
  console.error(fallback, error);
  return NextResponse.json({ error: fallback }, { status: 500 });
};

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import prisma from '@/lib/prisma';
import { DomainError } from '@/lib/finance/domain-error';
import { withOwnerContext } from '@/lib/server/with-owner-context';
import {
  createTransactionSchema,
  updateTransactionSchema,
} from '@/schemas/transaction.schema';
import {
  createExpense,
  deleteExpense,
  updateExpense,
} from '@/lib/finance/expense.service';
import { logFinanceEvent } from '@/lib/observability/finance-log';
import { listPlanningTransactions } from '@/lib/finance/planning-transactions.service';
import {
  fortnightPeriodParamError,
  parseFortnightPeriod,
} from '@/lib/finance/report-helpers';

const decimalToNumber = (value: unknown): number => {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (
    typeof value === 'object' &&
    value != null &&
    'toNumber' in value &&
    typeof (value as { toNumber: () => number }).toNumber === 'function'
  ) {
    return (value as { toNumber: () => number }).toNumber();
  }
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};

export async function GET(request: NextRequest) {
  try {
    return await withOwnerContext(request, async (context) => {
      const { ownerFilter } = context;

      const { searchParams } = new URL(request.url);
      const month = searchParams.get('month');
      const year = searchParams.get('year');
      const periodRaw = searchParams.get('period');
      const periodError = fortnightPeriodParamError(periodRaw);
      if (periodError) {
        return NextResponse.json({ error: periodError }, { status: 400 });
      }
      const period = parseFortnightPeriod(periodRaw);
      const type = searchParams.get('type');
      const isPaidParam = searchParams.get('is_paid');
      const excludeCreditInstallment =
        searchParams.get('exclude_credit_installment') === 'true' ||
        searchParams.get('exclude_credit_msi') === 'true';

      const isPaid =
        isPaidParam === 'true'
          ? true
          : isPaidParam === 'false'
            ? false
            : undefined;

      const combined = await listPlanningTransactions({
        ownerFilter,
        month,
        year,
        period,
        type,
        isPaid,
        excludeCreditInstallment,
      });

      return NextResponse.json(combined, { status: 200 });
    });
  } catch (error) {
    console.error('Error fetching transactions:', error);
    return NextResponse.json(
      { error: 'No se pudieron cargar los movimientos' },
      { status: 500 },
    );
  }
}

export async function POST(request: NextRequest) {
  // Assigned inside the withOwnerContext callback; `as` keeps the catch block
  // from narrowing it to null.
  let transactionCreateLog = null as {
    owner_type: string;
    owner_id: number;
    wallet_id: number | null;
    amount: number;
  } | null;

  try {
    return await withOwnerContext(request, async (context) => {
      const { ownerFilter } = context;

      const body = await request.json();
      const validatedData = createTransactionSchema.parse(body);

      if (validatedData.amount <= 0) {
        return NextResponse.json(
          { error: 'El monto debe ser mayor a 0' },
          { status: 400 },
        );
      }

      const category = await prisma.category.findFirst({
        where: { id: validatedData.category_id, kind: 'EXPENSE', ...ownerFilter },
      });
      if (!category) {
        return NextResponse.json(
          { error: 'Categoría no encontrada' },
          { status: 404 },
        );
      }

      const fortnight = await prisma.fortnight.findFirst({
        where: { id: validatedData.fortnight_id, ...ownerFilter },
        select: { id: true },
      });
      if (!fortnight) {
        return NextResponse.json(
          { error: 'Quincena no encontrada' },
          { status: 404 },
        );
      }

      const walletId =
        (validatedData as { wallet_id?: number | null }).wallet_id ??
        validatedData.payment_method_id ??
        validatedData.card_id ??
        null;

      if (walletId != null) {
        const wallet = await prisma.wallet.findFirst({
          where: { id: walletId, ...ownerFilter },
          select: { id: true },
        });
        if (!wallet) {
          return NextResponse.json(
            { error: 'Billetera no encontrada' },
            { status: 404 },
          );
        }
      }

      transactionCreateLog = {
        owner_type: context.ownerType,
        owner_id: context.ownerId,
        wallet_id: walletId,
        amount: validatedData.amount,
      };

      const created = await createExpense({
        fortnightId: validatedData.fortnight_id,
        categoryId: validatedData.category_id,
        description: validatedData.description,
        amount: validatedData.amount,
        isPaid: validatedData.is_paid ?? false,
        paymentDate: validatedData.payment_date ?? null,
        expenseTemplateId: validatedData.expense_template_id ?? null,
        walletId,
        creditInstallmentCurrent: validatedData.credit_installment_current ?? null,
        creditInstallmentTotal: validatedData.credit_installment_total ?? null,
        applyWalletDelta: validatedData.apply_wallet_delta,
      });

      return NextResponse.json(
        {
          ...created,
          amount: decimalToNumber(created.amount),
        },
        { status: 201 },
      );
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { error: 'Error de validación', details: error.issues },
        { status: 400 },
      );
    }

    if (
      error &&
      typeof error === 'object' &&
      'code' in error &&
      ((error as { code: string }).code === 'CREDIT_LIMIT_EXCEEDED' ||
        (error as { code: string }).code === 'INSUFFICIENT_WALLET_BALANCE')
    ) {
      if (transactionCreateLog) {
        logFinanceEvent(
          'warn',
          'finance.api.client_error',
          {
            route: 'POST /api/transactions',
            error_code: (error as { code: string }).code,
            ...transactionCreateLog,
          },
          request,
        );
      }
      return NextResponse.json(
        {
          error:
            error instanceof Error ? error.message : 'Movimiento no válido',
          code: (error as { code: string }).code,
        },
        { status: 400 },
      );
    }

    console.error('Error creating transaction:', error);
    return NextResponse.json(
      { error: 'No se pudo registrar el movimiento' },
      { status: 500 },
    );
  }
}

const UPDATE_LOCKED_MESSAGES: Record<string, string> = {
  EXPENSE_TRANSFER_LOCKED:
    'No se pueden actualizar por separado gastos generados por transferencias a la casa. Corrige o deshaz la transferencia en Operaciones.',
  EXPENSE_LOAN_PAYMENT_LOCKED:
    'No se pueden actualizar gastos generados automáticamente por pagos de préstamos',
  EXPENSE_CARD_PAYMENT_LOCKED:
    'No se pueden modificar gastos generados automáticamente por pagos de tarjeta; revierte el pago desde la tarjeta',
};

export async function PUT(request: NextRequest) {
  // Assigned inside the withOwnerContext callback; `as` keeps the catch block
  // from narrowing it to null.
  let transactionUpdateLog = null as {
    owner_type: string;
    owner_id: number;
    expense_id: number;
    wallet_id: number | null | undefined;
    amount: number | undefined;
  } | null;

  try {
    return await withOwnerContext(request, async (context) => {
      const { ownerFilter } = context;

      const { searchParams } = new URL(request.url);
      const id = searchParams.get('id');

      if (!id || isNaN(Number(id))) {
        return NextResponse.json(
          { error: 'ID inválido' },
          { status: 400 },
        );
      }

      const body = await request.json();
      const validatedData = updateTransactionSchema.parse(body);

      if (validatedData.amount !== undefined && validatedData.amount <= 0) {
        return NextResponse.json(
          { error: 'El monto debe ser mayor a 0' },
          { status: 400 },
        );
      }

      // Ownership gate only; transfer / loan / card-payment locks are enforced by updateExpense.
      const existing = await prisma.expense.findFirst({
        where: { id: Number(id), ...ownerFilter },
        select: { id: true, wallet_id: true },
      });

      if (!existing) {
        return NextResponse.json(
          { error: 'Movimiento no encontrado' },
          { status: 404 },
        );
      }

      const walletId =
        (validatedData as { wallet_id?: number | null }).wallet_id ??
        validatedData.card_id;

      if (validatedData.fortnight_id !== undefined) {
        const fortnight = await prisma.fortnight.findFirst({
          where: { id: validatedData.fortnight_id, ...ownerFilter },
          select: { id: true },
        });

        if (!fortnight) {
          return NextResponse.json({ error: 'Quincena no encontrada' }, { status: 404 });
        }
      }

      if (validatedData.category_id !== undefined) {
        const category = await prisma.category.findFirst({
          where: {
            id: validatedData.category_id,
            kind: 'EXPENSE',
            ...ownerFilter,
          },
          select: { id: true },
        });

        if (!category) {
          return NextResponse.json({ error: 'Categoría no encontrada' }, { status: 404 });
        }
      }

      if (walletId != null && walletId !== existing.wallet_id) {
        const wallet = await prisma.wallet.findFirst({
          where: { id: walletId, ...ownerFilter },
          select: { id: true },
        });

        if (!wallet) {
          return NextResponse.json({ error: 'Billetera no encontrada' }, { status: 404 });
        }
      }

      transactionUpdateLog = {
        owner_type: context.ownerType,
        owner_id: context.ownerId,
        expense_id: Number(id),
        wallet_id: walletId,
        amount: validatedData.amount,
      };

      const transaction = await updateExpense({
        id: Number(id),
        ownerFilter,
        fortnightId: validatedData.fortnight_id,
        categoryId: validatedData.category_id,
        description: validatedData.description,
        amount: validatedData.amount,
        isPaid: validatedData.is_paid,
        paymentDate: validatedData.payment_date,
        walletId,
      });

      return NextResponse.json(
        {
          ...transaction,
          amount: decimalToNumber(transaction.amount),
        },
        { status: 200 },
      );
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { error: 'Error de validación', details: error.issues },
        { status: 400 },
      );
    }
    if (
      error &&
      typeof error === 'object' &&
      'code' in error &&
      (error as { code: string }).code === 'P2025'
    ) {
      return NextResponse.json(
        { error: 'Movimiento no encontrado' },
        { status: 404 },
      );
    }
    if (
      error &&
      typeof error === 'object' &&
      'code' in error &&
      ((error as { code: string }).code === 'CREDIT_LIMIT_EXCEEDED' ||
        (error as { code: string }).code === 'INSUFFICIENT_WALLET_BALANCE')
    ) {
      if (transactionUpdateLog) {
        logFinanceEvent(
          'warn',
          'finance.api.client_error',
          {
            route: 'PUT /api/transactions',
            error_code: (error as { code: string }).code,
            ...transactionUpdateLog,
          },
          request,
        );
      }
      return NextResponse.json(
        {
          error:
            error instanceof Error ? error.message : 'Movimiento no válido',
          code: (error as { code: string }).code,
        },
        { status: 400 },
      );
    }
    const lockedMessage =
      error && typeof error === 'object' && 'code' in error
        ? UPDATE_LOCKED_MESSAGES[(error as { code: string }).code]
        : undefined;
    if (lockedMessage) {
      return NextResponse.json({ error: lockedMessage }, { status: 400 });
    }
    console.error('Error updating transaction:', error);
    return NextResponse.json(
      { error: 'No se pudo actualizar el movimiento' },
      { status: 500 },
    );
  }
}

export async function DELETE(request: NextRequest) {
  try {
    return await withOwnerContext(request, async (context) => {
      const { ownerFilter } = context;

      const { searchParams } = new URL(request.url);
      const id = searchParams.get('id');

      if (!id || isNaN(Number(id))) {
        return NextResponse.json(
          { error: 'ID inválido' },
          { status: 400 },
        );
      }

      const expenseId = Number(id);

      const existing = await prisma.expense.findFirst({
        where: { id: expenseId, ...ownerFilter },
        select: {
          id: true,
          wallet_id: true,
          amount: true,
          is_paid: true,
          transferAsUser: { select: { id: true } },
          loan_payment: { select: { id: true } },
        },
      });

      if (!existing) {
        return NextResponse.json(
          { error: 'Movimiento no encontrado' },
          { status: 404 },
        );
      }

      if (existing.transferAsUser != null) {
        return NextResponse.json(
          {
            error:
              'No se pueden eliminar por separado gastos generados por transferencias a la casa. Deshaz la transferencia en Operaciones.',
          },
          { status: 400 },
        );
      }

      if (existing.loan_payment != null) {
        return NextResponse.json(
          {
            error:
              'No se pueden eliminar gastos generados automáticamente por pagos de préstamos',
          },
          { status: 400 },
        );
      }

      const cardPaymentExpense = await prisma.creditCardPayment.findFirst({
        where: { expense_id: expenseId },
        select: { id: true },
      });
      if (cardPaymentExpense != null) {
        return NextResponse.json(
          {
            error:
              'No se pueden eliminar gastos generados automáticamente por pagos de tarjeta; revierte el pago desde la tarjeta',
          },
          { status: 400 },
        );
      }

      await deleteExpense({ id: expenseId, ownerFilter });

      return NextResponse.json(
        { message: 'Transaction deleted successfully' },
        { status: 200 },
      );
    });
  } catch (error) {
    if (
      error &&
      typeof error === 'object' &&
      'code' in error &&
      (error as { code: string }).code === 'P2025'
    ) {
      return NextResponse.json(
        { error: 'Movimiento no encontrado' },
        { status: 404 },
      );
    }
    if (error instanceof DomainError && error.code === 'EXPENSE_TRANSFER_LOCKED') {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (
      error &&
      typeof error === 'object' &&
      'code' in error &&
      (error as { code: string }).code === 'EXPENSE_LOAN_PAYMENT_LOCKED'
    ) {
      return NextResponse.json(
        {
          error:
            'No se pueden modificar gastos generados automáticamente por pagos de préstamos',
        },
        { status: 400 },
      );
    }
    if (
      error &&
      typeof error === 'object' &&
      'code' in error &&
      (error as { code: string }).code === 'EXPENSE_CARD_PAYMENT_LOCKED'
    ) {
      return NextResponse.json(
        {
          error:
            'No se pueden modificar gastos generados automáticamente por pagos de tarjeta; revierte el pago desde la tarjeta',
        },
        { status: 400 },
      );
    }
    console.error('Error deleting transaction:', error);
    return NextResponse.json(
      { error: 'No se pudo eliminar el movimiento' },
      { status: 500 },
    );
  }
}

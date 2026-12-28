import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/server';
import { todayCalendarDate, formatCalendarDate } from '@/lib/calendar-dates';
import {
  findLookalikeInstallment,
  lookalikeInstallmentWarning,
} from '@/lib/finance/card-installment-lookalike';
import { listInstallmentPlansForCard } from '@/lib/finance/credit-card-installment-plan.service';
import { createCreditCardPurchase } from '@/lib/finance/credit-card.service';
import {
  createExpense,
  toggleExpensePaid,
  updateExpense,
} from '@/lib/finance/expense.service';
import { isCreditWalletType } from '@/lib/finance/wallet-accounting';
import { listExpensesWithTotals } from '@/lib/finance/expense-list.service';
import { expenseEffectiveDate } from '@/lib/finance/expense-effective-date';
import { getWalletAmountForOwner } from '@/lib/finance/wallet.service';
import type { PaymentMethodType } from '@/generated/prisma/client';
import { createCreditCardPurchaseSchema } from '@/schemas/credit-card.schema';
import { defineOwnerTool } from '@/lib/mcp/define-tool';
import { McpToolError } from '@/lib/mcp/errors';
import { categoryRef, dateYmd, pagination, walletRef } from '@/lib/mcp/schemas';
import { namedTotals, out } from '@/lib/mcp/shapes';
import {
  resolveCategoryRef,
  resolveDateRange,
  resolveFortnightIdForDate,
  resolveWalletRef,
} from '@/lib/mcp/resolvers';

export function registerExpenseTools(server: McpServer) {
  defineOwnerTool(server, {
    name: 'add_expense',
    title: 'Registrar gasto',
    description:
      'Registra un gasto en cualquier billetera del contexto. Efectivo/débito bajan saldo; en una tarjeta es una compra que sube la deuda (con installment_current/installment_total para MSI). already_in_balance: true solo deja bitácora sin mover saldo ni deuda.',
    scope: 'write',
    annotations: { destructiveHint: false, idempotentHint: false },
    input: {
      ...walletRef,
      amount: z.number().positive().describe('Monto en MXN.'),
      description: z.string().trim().min(1).max(200).describe('Concepto.'),
      expense_date: dateYmd
        .optional()
        .describe('Fecha del gasto (YYYY-MM-DD). Default: hoy CDMX.'),
      ...categoryRef,
      already_in_balance: z
        .boolean()
        .default(false)
        .describe('true si el gasto ya está reflejado en el saldo o la deuda actual.'),
      is_paid: z
        .boolean()
        .default(true)
        .describe(
          'true = gasto pagado (mueve saldo); false = pendiente de pago en la quincena. Las compras con tarjeta siempre suben la deuda.',
        ),
      installment_current: z
        .number()
        .int()
        .positive()
        .optional()
        .describe('Solo tarjetas: mensualidad actual de una compra a MSI.'),
      installment_total: z
        .number()
        .int()
        .positive()
        .optional()
        .describe('Solo tarjetas: total de mensualidades (MSI); requiere installment_current.'),
    },
    run: async (agent, args) => {
      const expenseDate = args.expense_date ?? todayCalendarDate();
      const wallet = await resolveWalletRef(
        agent.ownerFilter,
        args.wallet_id,
        args.wallet_name,
      );
      const isCard = isCreditWalletType(wallet.type as PaymentMethodType);
      const hasInstallments =
        args.installment_current != null || args.installment_total != null;
      if (hasInstallments && !isCard) {
        throw new McpToolError(
          'VALIDATION',
          'installment_current / installment_total solo aplican a compras con tarjeta',
        );
      }

      if (isCard && args.category_id == null && !args.category_name) {
        throw new McpToolError('VALIDATION', 'Las compras con tarjeta requieren categoría.', {
          hint: 'Indica category_id o category_name (de list_categories).',
        });
      }
      const categoryId = await resolveCategoryRef(
        agent.ownerFilter,
        args.category_id,
        args.category_name,
      );
      const fortnightId = await resolveFortnightIdForDate(agent, expenseDate);

      if (isCard) {
        const purchaseInput = createCreditCardPurchaseSchema.parse({
          fortnight_id: fortnightId,
          category_id: categoryId ?? undefined,
          description: args.description,
          amount: args.amount,
          payment_date: expenseDate,
          already_in_card_balance: args.already_in_balance,
          credit_installment_current: args.installment_current ?? null,
          credit_installment_total: args.installment_total ?? null,
        });
        const lookalike =
          args.installment_total != null
            ? findLookalikeInstallment(
                { monthlyAmount: args.amount, totalInstallments: args.installment_total },
                (
                  await listInstallmentPlansForCard(wallet.id, agent.ownerFilter, {
                    activeOnly: true,
                  })
                ).map((plan) => ({
                  name: plan.name,
                  monthlyAmount: plan.installmentAmount,
                  totalInstallments: plan.totalInstallments,
                })),
              )
            : null;
        const purchase = await createCreditCardPurchase(
          wallet.id,
          agent.ownerFilter,
          purchaseInput,
        );
        return {
          expense_id: purchase.id,
          wallet_id: wallet.id,
          wallet_name: wallet.name,
          amount: args.amount,
          date: expenseDate,
          effect: 'debt_increase',
          new_balance_or_debt: await getWalletAmountForOwner(wallet.id, agent.ownerFilter),
          already_in_balance: args.already_in_balance,
          installment:
            args.installment_current != null && args.installment_total != null
              ? `${args.installment_current}/${args.installment_total}`
              : null,
          ...(lookalike ? { warning: lookalikeInstallmentWarning(lookalike, 'plan') } : {}),
        };
      }

      const created = await createExpense({
        fortnightId,
        categoryId,
        description: args.description,
        amount: args.amount,
        isPaid: args.is_paid,
        paymentDate: expenseDate,
        walletId: wallet.id,
        applyWalletDelta: args.is_paid && !args.already_in_balance,
      });

      return {
        expense_id: created.id,
        wallet_id: wallet.id,
        wallet_name: wallet.name,
        amount: args.amount,
        date: expenseDate,
        effect: args.is_paid ? 'balance_decrease' : 'pending_expense',
        new_balance_or_debt: await getWalletAmountForOwner(wallet.id, agent.ownerFilter),
        is_paid: args.is_paid,
        already_in_balance: args.already_in_balance,
      };
    },
  });

  defineOwnerTool(server, {
    name: 'list_expenses',
    title: 'Listar gastos por rango',
    description:
      'Lista gastos del contexto en un rango de fechas (default últimos 30 días), paginados, con totales del rango completo (todas las páginas) por billetera y categoría.',
    scope: 'read',
    input: {
      from: dateYmd.optional().describe('Inicio del rango. Con to; sin to llega a hoy.'),
      to: dateYmd.optional().describe('Fin del rango. Sin from, 30 días hacia atrás.'),
      last_n_days: z.number().int().min(1).max(366).optional().describe('Atajo: los últimos N días.'),
      last_n_months: z
        .number()
        .int()
        .min(1)
        .max(24)
        .optional()
        .describe('Atajo: desde el día 1 de hace N meses hasta hoy.'),
      ...walletRef,
      ...categoryRef,
      ...pagination,
    },
    output: {
      from: out.ymd,
      to: out.ymd,
      expenses: out.list({ id: z.number(), date: out.ymd, amount: out.money }),
      totals: out.row({
        by_wallet: out.list({ name: z.string(), amount: out.money }),
        by_category: out.list({ name: z.string(), amount: out.money }),
      }),
      ...out.page,
    },
    run: async (agent, args) => {
      const range = resolveDateRange(args);

      let walletId = args.wallet_id;
      if (args.wallet_name && walletId == null) {
        walletId = (
          await resolveWalletRef(agent.ownerFilter, undefined, args.wallet_name)
        ).id;
      }

      let categoryId = args.category_id;
      if (args.category_name && categoryId == null) {
        categoryId =
          (await resolveCategoryRef(
            agent.ownerFilter,
            undefined,
            args.category_name,
          )) ?? undefined;
      }

      const { totalCount, expenses, totals } = await listExpensesWithTotals(
        agent.ownerFilter,
        { from: range.from, to: range.to, walletId, categoryId },
        { limit: args.limit, offset: args.offset },
      );

      return {
        from: range.from,
        to: range.to,
        total_count: totalCount,
        offset: args.offset,
        limit: args.limit,
        expenses: expenses.map((expense) => ({
          id: expense.id,
          date: formatCalendarDate(expenseEffectiveDate(expense)),
          description: expense.description,
          amount: Number(expense.amount),
          wallet_id: expense.wallet_id,
          wallet_name: expense.wallet?.name ?? null,
          wallet_type: expense.wallet?.type ?? null,
          category_id: expense.category_id,
          category_name: expense.category?.name ?? null,
          is_paid: expense.is_paid,
          effect:
            expense.wallet?.type &&
            isCreditWalletType(expense.wallet.type as PaymentMethodType)
              ? 'debt_increase'
              : 'balance_decrease',
        })),
        totals: {
          by_wallet: namedTotals(totals.by_wallet),
          by_category: namedTotals(totals.by_category),
        },
      };
    },
  });

  defineOwnerTool(server, {
    name: 'update_expense',
    title: 'Editar gasto o marcarlo pagado',
    description:
      'Corrige monto, billetera, categoría, fecha o descripción y recalcula saldo/deuda sin tocar otras billeteras. Con solo is_paid marca el gasto pagado (mueve saldo/deuda) o pendiente (lo revierte).',
    scope: 'write',
    annotations: { destructiveHint: false, idempotentHint: true },
    input: {
      expense_id: z.number().int().positive().describe('Gasto, de list_expenses.'),
      amount: z.number().positive().optional().describe('Nuevo monto.'),
      description: z.string().trim().min(1).max(200).optional().describe('Nuevo concepto.'),
      expense_date: dateYmd.optional(),
      ...walletRef,
      ...categoryRef,
      is_paid: z
        .boolean()
        .optional()
        .describe('true = pagado (mueve saldo/deuda); false = pendiente en la quincena.'),
    },
    run: async (agent, args) => {
      const editsFields =
        args.amount != null ||
        args.description != null ||
        args.expense_date != null ||
        args.wallet_id != null ||
        args.wallet_name != null ||
        args.category_id != null ||
        args.category_name != null;

      if (!editsFields) {
        if (args.is_paid === undefined) {
          throw new McpToolError('VALIDATION', 'Indica al menos un campo a cambiar');
        }
        // Same path as the app's "pagado" toggle (keeps its transfer / loan guards).
        const expense = await toggleExpensePaid({
          id: args.expense_id,
          paid: args.is_paid,
          ownerFilter: agent.ownerFilter,
        });
        return {
          expense_id: expense.id,
          is_paid: expense.is_paid,
          amount: Number(expense.amount),
          description: expense.description,
          wallet_name: expense.wallet?.name ?? 'Efectivo',
        };
      }

      let walletId: number | null | undefined;
      if (args.wallet_id != null || args.wallet_name) {
        const wallet = await resolveWalletRef(
          agent.ownerFilter,
          args.wallet_id,
          args.wallet_name,
        );
        walletId = wallet.id;
      }

      let categoryId: number | undefined;
      if (args.category_id != null || args.category_name) {
        categoryId =
          (await resolveCategoryRef(
            agent.ownerFilter,
            args.category_id,
            args.category_name,
          )) ?? undefined;
      }

      let fortnightId: number | undefined;
      if (args.expense_date) {
        fortnightId = await resolveFortnightIdForDate(agent, args.expense_date);
      }

      const updated = await updateExpense({
        id: args.expense_id,
        ownerFilter: agent.ownerFilter,
        ...(args.amount != null ? { amount: args.amount } : {}),
        ...(args.description != null ? { description: args.description } : {}),
        ...(args.expense_date != null ? { paymentDate: args.expense_date } : {}),
        ...(fortnightId != null ? { fortnightId } : {}),
        ...(walletId !== undefined ? { walletId } : {}),
        ...(categoryId != null ? { categoryId } : {}),
        ...(args.is_paid !== undefined ? { isPaid: args.is_paid } : {}),
      });

      return { expense: updated };
    },
  });
}

import { z } from 'zod';
import {
  positiveIntSchema,
  positiveAmountSchema,
  dateStringSchema,
  optionalBooleanSchema,
  defaultBooleanSchema,
} from './common.schema';

// Transaction schemas (wallet_id = Wallet model; card_id/payment_method_id kept for backward compat)
export const createTransactionFieldsSchema = z.object({
  fortnight_id: positiveIntSchema,
  wallet_id: positiveIntSchema.nullable().optional(),
  card_id: positiveIntSchema.nullable().optional(),
  payment_method_id: positiveIntSchema.optional(),
  category_id: positiveIntSchema,
  description: z.string().trim().min(1, 'La descripción es requerida'),
  amount: positiveAmountSchema,
  is_paid: defaultBooleanSchema,
  payment_date: dateStringSchema.nullable().optional(),
  expense_template_id: positiveIntSchema.optional(),
  credit_installment_current: z.number().int().positive().optional().nullable(),
  credit_installment_total: z.number().int().positive().optional().nullable(),
  /** When paid, whether to adjust wallet balance. Default true. */
  apply_wallet_delta: optionalBooleanSchema,
});

export const withPaidWalletRefine = <T extends z.ZodTypeAny>(schema: T) =>
  schema.refine(
    (d: unknown) => {
      const o = d as {
        is_paid?: boolean;
        wallet_id?: number | null;
        payment_method_id?: number;
        card_id?: number | null;
      };
      if (!o.is_paid) return true;
      return (
        (o.wallet_id != null && o.wallet_id > 0) ||
        (o.payment_method_id != null && o.payment_method_id > 0) ||
        (o.card_id != null && o.card_id > 0)
      );
    },
    {
      message: 'La billetera es requerida para un gasto pagado',
      path: ['wallet_id'],
    },
  );

export const withCreditInstallmentPairRefine = <T extends z.ZodTypeAny>(schema: T) =>
  schema.refine((d: unknown) => {
    const o = d as {
      credit_installment_current?: number | null;
      credit_installment_total?: number | null;
    };
    const c = o.credit_installment_current;
    const t = o.credit_installment_total;
    if (c == null && t == null) return true;
    if (c == null || t == null) return false;
    return c <= t;
  }, {
    message: 'Cuota: indica cuota actual y total (actual ≤ total)',
    path: ['credit_installment_current'],
  });

export const createTransactionSchema = withPaidWalletRefine(
  withCreditInstallmentPairRefine(createTransactionFieldsSchema),
);

export const updateTransactionSchema = z.object({
  fortnight_id: positiveIntSchema.optional(),
  wallet_id: positiveIntSchema.nullable().optional(),
  card_id: positiveIntSchema.nullable().optional(),
  category_id: positiveIntSchema.optional(),
  description: z.string().trim().min(1).optional(),
  amount: positiveAmountSchema.optional(),
  is_paid: optionalBooleanSchema,
  payment_date: dateStringSchema.nullable().optional(),
});

export const updatePaidSchema = z.object({
  paid: z.boolean(),
  /** When marking paid, whether to debit the wallet. Default true. */
  apply_wallet_delta: optionalBooleanSchema,
});

/** Empty / unset wallet → null (quick-capture forms may use 0 / null before selection). */
export const optionalPaymentMethodIdSchema = z
  .union([z.number().int().positive(), z.literal(0), z.null(), z.undefined()])
  .transform((value): number | null => {
    if (value == null || value === 0) return null;
    return value;
  });

export const addExpenseSchema = z
  .object({
    name: z.string().trim().min(1, 'El nombre es requerido'),
    categoryId: z.number().int().positive('La categoría es requerida'),
    amount: z.number().positive('El monto debe ser mayor a 0'),
    paymentMethodId: z
      .number()
      .int()
      .positive('Selecciona la billetera'),
    date: dateStringSchema,
    isPaid: z.boolean(),
    isRecurring: z.boolean(),
    applyToBothFortnights: z.boolean(),
    expenseTemplateId: z.number().int().positive().optional().nullable(),
    /** When paid, whether to adjust wallet balance. Default true. */
    applyWalletDelta: z.boolean().optional(),
  })
  .refine(
    (data) => {
      // "Aplicar a ambas quincenas" can only be true if "Es recurrente" is true
      if (data.applyToBothFortnights && !data.isRecurring) {
        return false;
      }
      return true;
    },
    {
      message: 'Debe marcar "Es recurrente" para aplicar a ambas quincenas',
      path: ['applyToBothFortnights'],
    },
  );

/** Quick-capture form (global FAB): wallet only required when paid. */
export const quickExpenseSchema = z
  .object({
    name: z.string().trim().min(1, 'El nombre es requerido'),
    categoryId: z.number().int().positive('La categoría es requerida'),
    amount: z.number().positive('El monto debe ser mayor a 0'),
    paymentMethodId: optionalPaymentMethodIdSchema,
    date: dateStringSchema,
    isPaid: z.boolean(),
    applyWalletDelta: z.boolean(),
  })
  .refine(
    (data) => data.paymentMethodId != null && data.paymentMethodId > 0,
    {
      message: 'Selecciona la billetera o tarjeta',
      path: ['paymentMethodId'],
    },
  );

export type QuickExpenseFormValues = {
  name: string;
  categoryId: number;
  amount: number;
  paymentMethodId: number | null;
  date: string;
  isPaid: boolean;
  applyWalletDelta: boolean;
};

export const quickIncomeSchema = z
  .object({
    name: z.string().trim().min(1, 'El nombre es requerido'),
    categoryId: z.number().int().positive('La categoría es requerida'),
    amount: z.number().positive('El monto debe ser mayor a 0'),
    paymentMethodId: optionalPaymentMethodIdSchema,
    date: dateStringSchema,
  })
  .refine((data) => data.paymentMethodId != null && data.paymentMethodId > 0, {
    message: 'Selecciona la billetera de efectivo o débito',
    path: ['paymentMethodId'],
  });

export type QuickIncomeFormValues = z.infer<typeof quickIncomeSchema>;

// Type exports
export const addIncomeFormSchema = z.object({
  name: z.string().trim().min(1, 'El nombre es requerido'),
  categoryId: z.number().int().positive('La categoría es requerida'),
  amount: z.number().positive('El monto debe ser mayor a 0'),
  walletId: z.number().int().positive('La billetera es requerida'),
  date: dateStringSchema,
});

export type CreateTransactionInput = z.infer<typeof createTransactionSchema>;
export type UpdateTransactionInput = z.infer<typeof updateTransactionSchema>;
export type UpdatePaidInput = z.infer<typeof updatePaidSchema>;
export type AddExpenseFormValues = z.infer<typeof addExpenseSchema>;
export type AddIncomeFormValues = z.infer<typeof addIncomeFormSchema>;

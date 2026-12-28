import { z } from 'zod';
import { dateStringSchema, requiredStringSchema } from '@/schemas/common.schema';

const incomeAmountSchema = z
  .number()
  .min(0, 'El monto debe ser mayor o igual a 0')
  .max(99999999.99, 'El monto es demasiado grande');

/** PATCH /api/incomes/[id]: only the fields that change. */
export const editIncomeSchema = z.object({
  source: requiredStringSchema.max(255).optional(),
  amount: incomeAmountSchema.optional(),
  received_at: dateStringSchema.optional(),
  wallet_id: z.number().int().positive().optional(),
  category_id: z.number().int().positive().optional(),
});

/** Same fields as `addIncomeFormSchema`; a planned income may have no wallet or category yet (0). */
export const editIncomeFormSchema = z.object({
  name: z.string().trim().min(1, 'El nombre es requerido').max(255),
  categoryId: z.number().int().min(0),
  amount: incomeAmountSchema,
  walletId: z.number().int().min(0),
  date: dateStringSchema,
});

export type EditIncomePayload = z.infer<typeof editIncomeSchema>;
export type EditIncomeFormValues = z.infer<typeof editIncomeFormSchema>;

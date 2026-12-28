import { z } from 'zod';
import { dateStringSchema } from './common.schema';

const nullablePositiveIntFromForm = z.preprocess(
  (value) => {
    if (value === undefined || value === null || value === '') return null;
    return Number(value);
  },
  z.number().int().positive().nullable(),
);

const positiveAmountFromForm = z.preprocess(
  (value) => Number(value),
  z.number().positive('El monto debe ser mayor a 0'),
);

const positiveIntFromForm = z.preprocess(
  (value) => Number(value),
  z.number().int().positive('Debe ser mayor a 0'),
);

export const loanTypeSchema = z.enum(['PERSONAL', 'PAYROLL']);
export const loanPaymentFrequencySchema = z.enum([
  'WEEKLY',
  'FORTNIGHTLY',
  'MONTHLY',
]);
export const loanPaymentSourceSchema = z.enum([
  'WALLET',
  'PAYROLL_DEDUCTION',
]);
export const loanPaymentActionSchema = z.enum([
  'MARK_PAID',
  'MARK_PAID_EXTERNAL',
  'MARK_SCHEDULED',
  'SKIP',
  'CANCEL',
]);
export const loanPaymentStatusSchema = z.enum([
  'SCHEDULED',
  'PAID',
  'SKIPPED',
  'CANCELLED',
]);
export const loanStatusSchema = z.enum([
  'ACTIVE',
  'PAID_OFF',
  'PAUSED',
  'CANCELLED',
]);

export const createLoanSchema = z
  .object({
    name: z.string().trim().min(1, 'El nombre es obligatorio'),
    lender: z.string().trim().min(1, 'El prestamista es obligatorio').optional(),
    lenderId: nullablePositiveIntFromForm.optional(),
    type: loanTypeSchema,
    principalAmount: positiveAmountFromForm,
    paymentAmount: positiveAmountFromForm,
    paymentCount: positiveIntFromForm,
    frequency: loanPaymentFrequencySchema,
    startDate: dateStringSchema,
    paymentSource: loanPaymentSourceSchema,
    sourceWalletId: nullablePositiveIntFromForm.optional(),
    linkedWalletId: nullablePositiveIntFromForm.optional(),
    incomeTemplateId: nullablePositiveIntFromForm.optional(),
    notes: z.string().trim().max(500).optional().nullable(),
  })
  .superRefine((data, ctx) => {
    if (!data.lender && !data.lenderId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['lender'],
        message: 'El prestamista es obligatorio',
      });
    }

    if (data.paymentSource === 'WALLET' && !data.sourceWalletId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['sourceWalletId'],
        message: 'Selecciona la billetera que pagará el préstamo',
      });
    }

    if (data.paymentSource === 'PAYROLL_DEDUCTION' && data.type !== 'PAYROLL') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['paymentSource'],
        message: 'La deducción de nómina solo aplica a préstamos de nómina',
      });
    }
  });

export const updateLoanPaymentSchema = z
  .object({
    action: loanPaymentActionSchema.optional(),
    // Backward-compatible shape for existing callers; normalized in the service.
    status: loanPaymentStatusSchema.optional(),
    paidAt: dateStringSchema.optional().nullable(),
    sourceWalletId: nullablePositiveIntFromForm.optional(),
    note: z.string().trim().max(500).optional().nullable(),
  })
  .superRefine((data, ctx) => {
    if (!data.action && !data.status) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['action'],
        message: 'Selecciona una acción para el pago del préstamo',
      });
    }
  });

export const updateLoanSchema = z.object({
  name: z.string().trim().min(1, 'El nombre es obligatorio').optional(),
  /** How much was lent. Changing it never moves installments. */
  principalAmount: positiveAmountFromForm.optional(),
  lender: z.string().trim().min(1, 'El prestamista es obligatorio').optional(),
  lenderId: nullablePositiveIntFromForm.optional(),
  linkedWalletId: nullablePositiveIntFromForm.optional(),
  incomeTemplateId: nullablePositiveIntFromForm.optional(),
  notes: z.string().trim().max(500).optional().nullable(),
  status: loanStatusSchema
    .refine((status) => status !== 'PAID_OFF', {
      message: 'El estado pagado se deriva del calendario de pagos',
    })
    .optional(),
});

export type CreateLoanInput = z.infer<typeof createLoanSchema>;
export type UpdateLoanInput = z.infer<typeof updateLoanSchema>;
export type UpdateLoanPaymentInput = z.infer<typeof updateLoanPaymentSchema>;

export const batchUpdateLoanPaymentsSchema = z.object({
  paymentIds: z
    .array(z.number().int().positive())
    .min(1, 'Selecciona al menos un pago'),
  action: z.enum(['MARK_PAID', 'MARK_PAID_EXTERNAL']),
  paidAt: dateStringSchema.optional(),
  sourceWalletId: nullablePositiveIntFromForm.optional(),
  note: z.string().trim().max(500).optional().nullable(),
});

export type BatchUpdateLoanPaymentsInput = z.infer<
  typeof batchUpdateLoanPaymentsSchema
>;

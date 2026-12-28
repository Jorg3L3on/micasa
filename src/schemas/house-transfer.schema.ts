import { z } from 'zod';
import { dateStringSchema } from '@/schemas/common.schema';

const transferAmountSchema = z
  .number()
  .min(0.01, 'El monto debe ser mayor a 0')
  .max(99999999.99, 'El monto es demasiado grande');

const transferNoteSchema = z.string().trim().max(500, 'La nota es demasiado larga');

const walletIdSchema = z.number().int().positive('Elige una billetera');

/** What the person saw when they decided: another state on the server refuses the change. */
export const transferVersionSchema = z.string().min(1).max(100);

/** PATCH /api/transfers/[id]: only the fields that change. An empty note removes it. */
export const correctHouseTransferSchema = z.object({
  version: transferVersionSchema,
  amount: transferAmountSchema.optional(),
  date: dateStringSchema.optional(),
  note: transferNoteSchema.optional(),
  user_wallet_id: walletIdSchema.optional(),
  house_wallet_id: walletIdSchema.optional(),
});

/** POST /api/transfers/[id]/receive */
export const receiveHouseTransferSchema = z.object({
  wallet_id: walletIdSchema,
});

export const houseTransferFormSchema = z.object({
  amount: transferAmountSchema,
  date: dateStringSchema,
  note: transferNoteSchema,
  /** Null while the money left, or entered, no wallet. */
  userWalletId: walletIdSchema.nullable(),
  houseWalletId: walletIdSchema.nullable(),
});

export type CorrectHouseTransferPayload = z.infer<typeof correctHouseTransferSchema>;
export type HouseTransferFormValues = z.infer<typeof houseTransferFormSchema>;

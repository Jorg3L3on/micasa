import '@/lib/zod-spanish';
import { z } from 'zod';

const blankToUndefined = (value: unknown) =>
  typeof value === 'string' && value.trim() === '' ? undefined : value;

const PERIOD_ALIASES: Record<string, string> = { '1': 'FIRST', '2': 'SECOND' };

const optionalInt = z.preprocess(
  blankToUndefined,
  z.coerce.number().int().min(0).max(9999).optional(),
);

/** Filters that live in the `/transactions` URL. */
export const transactionsScopeSchema = z.object({
  month: optionalInt,
  year: optionalInt,
  period: z.preprocess((value) => {
    if (typeof value !== 'string') return value;
    const normalized = value.trim().toUpperCase();
    return PERIOD_ALIASES[normalized] ?? (normalized || undefined);
  }, z.enum(['FIRST', 'SECOND']).optional()),
  /** Any other value means both types, as in GET /api/transactions. */
  type: z.enum(['income', 'expense']).optional().catch(undefined),
});

/** GET /api/transactions/page query string. */
export const transactionsPageQuerySchema = transactionsScopeSchema.extend({
  q: z.string().max(500).optional(),
  category: z.preprocess(blankToUndefined, z.string().max(500).optional()),
  paymentMethod: z.preprocess(blankToUndefined, z.string().max(500).optional()),
  sort: z.enum(['date', 'description', 'amount']).optional(),
  dir: z.enum(['asc', 'desc']).default('asc'),
  offset: z.coerce.number().int().min(0).max(100_000_000).default(0),
  /** Also return the filter dropdown options. */
  options: z.literal('1').optional(),
});

export type TransactionsScope = z.infer<typeof transactionsScopeSchema>;
export type TransactionsPageQuery = z.infer<typeof transactionsPageQuerySchema>;

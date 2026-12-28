import { Prisma } from '@/generated/prisma/client';

/**
 * From this day on, receiving an income always sets `wallet_credited`: the column
 * reached production on 2026-09-25. An income dated later and still not credited
 * cannot have been received before the column existed.
 */
const CREDITED_FLAG_SINCE = '2026-09-26';

/**
 * True only for an `"Income"` row (alias `i`) known to be waiting for Recibir quincena.
 *
 * `wallet_credited = false` is not enough: incomes received before the column existed,
 * imported rows, house transfers without a house wallet, and quick wallet incomes and
 * house transfers saved before they set the mark are false too. What tells
 * them apart is how the row was created, which `AuditLog` keeps since 2026-10-23:
 * - from a template: nothing is received until the flag turns true;
 * - by hand: a planned income is written alone, while every path that received the
 *   money also wrote a wallet, a transfer or an expense in the same transaction.
 *
 * Without that evidence (older rows, rows written outside the app) it is false, so
 * the caller keeps showing the income.
 */
export const INCOME_KNOWN_PLANNED_SQL = Prisma.sql`(
  NOT i.wallet_credited
  AND NOT EXISTS (
    SELECT 1 FROM "AuditLog" a
     WHERE a.entity_type = 'Income' AND a.entity_id = i.id::text
       AND (a.before ->> 'wallet_credited' = 'true' OR a.after ->> 'wallet_credited' = 'true'))
  AND (
    EXISTS (
      SELECT 1 FROM "AuditLog" a
       WHERE a.entity_type = 'Income' AND a.entity_id = i.id::text
         AND a.action = 'CREATE' AND a.source <> 'SYSTEM'
         AND (a.after ->> 'income_template_id' IS NOT NULL
              OR NOT EXISTS (SELECT 1 FROM "AuditLog" o WHERE o.txid = a.txid AND o.id <> a.id)))
    OR (
      i.income_template_id IS NOT NULL
      AND i.received_at >= ${CREDITED_FLAG_SINCE}::timestamp
      AND NOT EXISTS (
        SELECT 1 FROM "AuditLog" a
         WHERE a.entity_type = 'Income' AND a.entity_id = i.id::text
           AND 'received_at' = ANY (a.changed_fields)))))`;

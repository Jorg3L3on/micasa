import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { DB_URL, auditRowsSince, closeTestPool, testPool, type AuditRow } from './db-test-utils'

/**
 * Undoing a statement import is one labelled batch: every audit row it produces
 * shares the request's batch_id and the label.
 */
describe.skipIf(!DB_URL)('statement import rollback batch (DB)', () => {
  let prisma: typeof import('@/lib/prisma').default
  let audit: typeof import('@/lib/server/audit/audit-context')
  let userId = 0
  let cardId = 0

  const maxId = async () => {
    const { rows } = await testPool().query<{ id: string }>(`SELECT coalesce(max(id), 0)::text AS id FROM "AuditLog"`)
    return rows[0]!.id
  }
  const rowsSince = async (since: string): Promise<AuditRow[]> => {
    const client = await testPool().connect()
    try {
      return await auditRowsSince(client, since)
    } finally {
      client.release()
    }
  }

  beforeAll(async () => {
    prisma = (await import('@/lib/prisma')).default
    audit = await import('@/lib/server/audit/audit-context')
    await audit.runWithAuditActor({ source: 'SYSTEM', label: 'test setup' }, async () => {
      const user = await prisma.user.create({
        data: { name: 'Importa', email: `import-${randomUUID()}@example.test`, password: 'x' },
      })
      userId = user.id
      const card = await prisma.wallet.create({
        data: { name: 'Mercado Pago', type: 'CREDIT_CARD', credit_limit: 10000, cutoff_day: 20, due_day: 5, user_id: user.id },
      })
      cardId = card.id
    })
  })

  afterAll(async () => {
    await closeTestPool()
  })

  const expectOneBatch = (rows: AuditRow[], label: string) => {
    expect(rows.length).toBeGreaterThan(0)
    expect(new Set(rows.map((r) => r.batch_id)).size).toBe(1)
    expect(rows.every((r) => r.label === label)).toBe(true)
    expect(rows.every((r) => r.source === 'WEB' && r.actor_user_id === userId)).toBe(true)
    expect(rows.some((r) => r.metadata?.missing_actor)).toBe(false)
  }

  it('a rollback is one labelled batch', async () => {
    const { writeStatementImport } = await import('./statement-import-fixture')
    const { rollbackCreditCardStatementImport } = await import(
      '@/lib/server/credit-card-statement/rollback-statement-import.service'
    )
    const importId = await audit.runWithAuditActor({ source: 'SYSTEM', label: 'test setup' }, () =>
      writeStatementImport({
        userId,
        cardId,
        provider: 'MERCADO_PAGO',
        total: 350,
        lines: [
          { day: '2026-09-02', text: 'Compra en OXXO', amount: 150 },
          { day: '2026-09-05', text: 'Compra en Farmacia', amount: 200 },
        ],
      }),
    )

    const beforeRollback = await maxId()
    await audit.runWithAuditActor(
      { source: 'WEB', userId, actorName: 'Importa', sessionId: randomUUID() },
      () =>
        rollbackCreditCardStatementImport({
          creditCardWalletId: cardId,
          importId,
          ownerFilter: { user_id: userId, house_id: null },
        }),
    )
    const rolledBack = await rowsSince(beforeRollback)
    expectOneBatch(rolledBack, 'Reversión de importación de estado de cuenta: Mercado Pago')
    expect(rolledBack.filter((r) => r.entity_type === 'Expense' && r.action === 'DELETE')).toHaveLength(2)
    expect(rolledBack.some((r) => r.entity_type === 'CreditCardStatementImport')).toBe(true)
  })
})

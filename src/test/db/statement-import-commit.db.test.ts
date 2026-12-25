import { randomUUID } from 'node:crypto'
import { Client } from 'pg'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { StatementImportCommitOptions } from '@/lib/server/credit-card-statement/statement-import.service'
import { DB_URL, auditRowsSince, closeTestPool, testPool } from './db-test-utils'

// Only the PDF text layer is replaced: the "file" is the statement text itself,
// so the real parsers and the real commit run.
const asText = async (buffer: Buffer) => buffer.toString('utf8')
vi.mock('@/lib/server/credit-card-statement/parse-ca-departamental-statement', async (original) => ({
  ...(await original<object>()),
  extractCaDepartamentalStatementText: asText,
}))
vi.mock('@/lib/server/credit-card-statement/parse-ca-efectivo-statement', async (original) => ({
  ...(await original<object>()),
  extractCaEfectivoStatementText: asText,
}))

type Line = { day: string; text: string; amount: string; installment?: string }

const statement = (title: string, lines: Line[]) =>
  [
    title,
    'Fecha de Corte: 10/MAR/26',
    'Fecha Límite de Pago: 03/ABR/26',
    'PERÍODO: 11/FEB/26 - 10/MAR/26',
    'TARJETA TITULAR NO. 1234567890123456',
    ...lines.flatMap((l) => [`${l.day} ${l.text} $ ${l.amount}`, ...(l.installment ? [l.installment] : [])]),
    'TOTAL:',
  ].join('\n')

/** Charges (COMPRA) and payments (PAGO). */
const departamental = (lines: Line[]) => statement('TARJETA C&A BRADESCARD', lines)
/** Charges, or MSI rows when the line carries an unfinished installment. */
const efectivo = (lines: Line[]) => statement('PRÉSTAMO PERSONAL C&A BRADESCARD', lines)

describe.skipIf(!DB_URL)('statement import commit (DB)', () => {
  let prisma: typeof import('@/lib/prisma').default
  let audit: typeof import('@/lib/server/audit/audit-context')
  let service: typeof import('@/lib/server/credit-card-statement/statement-import.service')

  const asSystem = <T>(fn: () => Promise<T>) =>
    audit.runWithAuditActor({ source: 'SYSTEM', label: 'test setup' }, fn)

  const newCard = () =>
    asSystem(async () => {
      const user = await prisma.user.create({
        data: { name: 'Importa', email: `import-${randomUUID()}@example.test`, password: 'x' },
      })
      const card = await prisma.wallet.create({
        data: { name: 'C&A', type: 'CREDIT_CARD', amount: 1000, credit_limit: 90000, cutoff_day: 10, due_day: 3, user_id: user.id },
      })
      return { userId: user.id, cardId: card.id }
    })
  type Card = Awaited<ReturnType<typeof newCard>>

  const importText = (
    { userId, cardId }: Card,
    provider: 'CA_DEPARTAMENTAL' | 'CA_EFECTIVO',
    text: string,
    options: { skipDuplicates?: boolean; commitOptions?: StatementImportCommitOptions } = {},
  ) =>
    audit.runWithAuditActor({ source: 'WEB', userId, actorName: 'Importa', sessionId: randomUUID() }, () =>
      service.importStatementPdf(provider, {
        buffer: Buffer.from(text),
        fileName: 'estado.pdf',
        mimeType: 'application/pdf',
        storeFile: false,
        creditCardWalletId: cardId,
        ownerType: 'user',
        ownerId: userId,
        ownerFilter: { user_id: userId, house_id: null },
        categoryId: null,
        skipDuplicates: options.skipDuplicates ?? true,
        createdByUserId: userId,
        commitOptions: options.commitOptions,
      }),
    )

  const amounts = async ({ cardId }: Card) => {
    const [charges, payments, scheduled, wallet] = await Promise.all([
      prisma.expense.findMany({ where: { wallet_id: cardId }, orderBy: { id: 'asc' } }),
      prisma.creditCardPayment.findMany({ where: { credit_card_wallet_id: cardId }, orderBy: { id: 'asc' } }),
      prisma.creditCardScheduledPayment.findMany({ where: { credit_card_wallet_id: cardId }, orderBy: { id: 'asc' } }),
      prisma.wallet.findUniqueOrThrow({ where: { id: cardId } }),
    ])
    const text = (rows: Array<{ amount: { toFixed: (n: number) => string } }>) => rows.map((r) => r.amount.toFixed(2))
    return {
      charges: text(charges),
      payments: text(payments),
      scheduled: text(scheduled),
      debt: wallet.amount.toFixed(2),
    }
  }

  beforeAll(async () => {
    prisma = (await import('@/lib/prisma')).default
    audit = await import('@/lib/server/audit/audit-context')
    service = await import('@/lib/server/credit-card-statement/statement-import.service')
  })

  afterAll(async () => {
    await closeTestPool()
  })

  // Prisma sends 87.18 as 87.18000000000001 and 0.07 as 0.07000000000000001.
  it('re-importing the same file skips amounts a JS float cannot carry exactly', async () => {
    const card = await newCard()
    const purchases = departamental([
      { day: '15/02', text: 'COMPRA DEMO UNO', amount: '87.18' },
      { day: '16/02', text: 'COMPRA DEMO DOS', amount: '0.07' },
      { day: '17/02', text: 'PAGO DEMO', amount: '91.10' },
    ])
    const installments = efectivo([
      { day: '15/02', text: 'DISPOSICION EFTVO DEMO', amount: '83.26', installment: '02/06' },
    ])
    await importText(card, 'CA_DEPARTAMENTAL', purchases)
    await importText(card, 'CA_EFECTIVO', installments)
    const first = await amounts(card)
    expect(first).toEqual({
      charges: ['87.18', '0.07'],
      payments: ['91.10'],
      scheduled: ['83.26'],
      debt: '996.15',
    })

    const again = await importText(card, 'CA_DEPARTAMENTAL', purchases)
    const againInstallments = await importText(card, 'CA_EFECTIVO', installments)
    expect(again).toMatchObject({ expensesCreated: 0, paymentsCreated: 0, duplicatesSkipped: 3 })
    expect(againInstallments).toMatchObject({ scheduledCreated: 0, duplicatesSkipped: 1 })
    expect(await amounts(card)).toEqual(first)
  })

  it('a repeated line in one file: purchases stay, payments and MSI rows are skipped', async () => {
    const twice = (line: Line) => [line, line]
    const purchases = departamental([
      ...twice({ day: '15/02', text: 'COMPRA DEMO CAFE', amount: '45.00' }),
      ...twice({ day: '16/02', text: 'PAGO DEMO', amount: '100.00' }),
    ])
    const installments = efectivo(twice({ day: '15/02', text: 'DISPOSICION EFTVO DEMO', amount: '83.26', installment: '02/06' }))

    const card = await newCard()
    expect(await importText(card, 'CA_DEPARTAMENTAL', purchases)).toMatchObject({
      expensesCreated: 2,
      paymentsCreated: 1,
      duplicatesSkipped: 1,
    })
    expect(await importText(card, 'CA_EFECTIVO', installments)).toMatchObject({
      scheduledCreated: 1,
      duplicatesSkipped: 1,
    })
    expect((await amounts(card)).debt).toBe('990.00')

    const all = await newCard()
    expect(await importText(all, 'CA_DEPARTAMENTAL', purchases, { skipDuplicates: false })).toMatchObject({
      expensesCreated: 2,
      paymentsCreated: 2,
      duplicatesSkipped: 0,
    })
    expect(await importText(all, 'CA_EFECTIVO', installments, { skipDuplicates: false })).toMatchObject({
      scheduledCreated: 2,
      duplicatesSkipped: 0,
    })
    expect((await amounts(all)).debt).toBe('890.00')
  })

  it('same text and amount on another day, or another amount on the same day, is not a duplicate', async () => {
    const card = await newCard()
    await importText(card, 'CA_DEPARTAMENTAL', departamental([{ day: '15/02', text: 'COMPRA DEMO', amount: '45.00' }]))
    const result = await importText(
      card,
      'CA_DEPARTAMENTAL',
      departamental([
        { day: '14/02', text: 'COMPRA DEMO', amount: '45.00' },
        { day: '15/02', text: 'COMPRA DEMO', amount: '45.01' },
        { day: '15/02', text: 'COMPRA DEMO', amount: '45.00' },
        { day: '16/02', text: 'COMPRA DEMO', amount: '45.00' },
      ]),
    )
    expect(result).toMatchObject({ expensesCreated: 3, duplicatesSkipped: 1 })
  })

  it('a bank charge declared with a payment does not hide the statement line', async () => {
    const card = await newCard()
    const text = departamental([{ day: '15/02', text: 'COMPRA INTERESES', amount: '45.00' }])
    const first = await importText(card, 'CA_DEPARTAMENTAL', text)
    const expense = await prisma.expense.findFirstOrThrow({ where: { statement_import_id: first.importId } })
    await asSystem(() =>
      prisma.creditCardPayment.create({
        data: {
          amount: 45,
          paid_at: new Date('2026-02-20T18:00:00Z'),
          credit_card_wallet_id: card.cardId,
          bank_charge_expense_id: expense.id,
          user_id: card.userId,
        },
      }),
    )
    expect(await importText(card, 'CA_DEPARTAMENTAL', text)).toMatchObject({ expensesCreated: 1, duplicatesSkipped: 0 })
  })

  it('a purchase typed by hand does not count as a duplicate of the statement line', async () => {
    const card = await newCard()
    const text = departamental([{ day: '15/02', text: 'COMPRA DEMO', amount: '45.00' }])
    const { importId } = await importText(card, 'CA_DEPARTAMENTAL', text)
    await asSystem(() =>
      prisma.expense.updateMany({ where: { statement_import_id: importId }, data: { statement_import_id: null } }),
    )
    expect(await importText(card, 'CA_DEPARTAMENTAL', text)).toMatchObject({ expensesCreated: 1, duplicatesSkipped: 0 })
  })

  it('spreads a file over three quincenas, creating only the missing one', async () => {
    const card = await newCard()
    const { resolveOrCreateFortnight } = await import('@/lib/fortnights')
    const owner = { ownerType: 'user' as const, ownerId: card.userId, year: 2026 }
    const febFirst = await asSystem(() => resolveOrCreateFortnight({ ...owner, month: 2, period: 'FIRST' }))
    const marFirst = await asSystem(() => resolveOrCreateFortnight({ ...owner, month: 3, period: 'FIRST' }))

    await importText(
      card,
      'CA_DEPARTAMENTAL',
      departamental([
        { day: '14/02', text: 'COMPRA A', amount: '1.00' },
        { day: '15/02', text: 'COMPRA B', amount: '2.00' },
        { day: '27/02', text: 'COMPRA C', amount: '3.00', installment: '02/06' },
        { day: '28/02', text: 'COMPRA D', amount: '4.00' },
        { day: '10/03', text: 'COMPRA E', amount: '5.00' },
      ]),
    )

    const fortnights = await prisma.fortnight.findMany({ where: { user_id: card.userId }, orderBy: { id: 'asc' } })
    expect(fortnights.map((f) => `${f.month}-${f.period}`)).toEqual(['2-FIRST', '3-FIRST', '2-SECOND'])
    const febSecond = fortnights[2]!
    const charges = await prisma.expense.findMany({ where: { wallet_id: card.cardId }, orderBy: { id: 'asc' } })
    expect(charges.map((e) => [e.description, e.fortnight_id, e.payment_date?.toISOString().slice(0, 10)])).toEqual([
      ['COMPRA A', febFirst.id, '2026-02-14'],
      ['COMPRA B', febSecond.id, '2026-02-15'],
      ['COMPRA C', febSecond.id, '2026-02-27'],
      ['COMPRA D', marFirst.id, '2026-02-28'],
      ['COMPRA E', marFirst.id, '2026-03-10'],
    ])
    expect(charges.map((e) => [e.credit_installment_current, e.credit_installment_total])).toEqual([
      [null, null],
      [null, null],
      [2, 6],
      [null, null],
      [null, null],
    ])
  })

  it('an MSI-only file writes only the schedule', async () => {
    const card = await newCard()
    const result = await importText(
      card,
      'CA_EFECTIVO',
      efectivo([
        { day: '15/02', text: 'DISPOSICION EFTVO UNO', amount: '100.10', installment: '02/06' },
        { day: '16/01', text: 'DISPOSICION EFTVO DOS', amount: '200.20', installment: '03/12' },
      ]),
    )
    expect(result).toMatchObject({ expensesCreated: 0, paymentsCreated: 0, scheduledCreated: 2 })
    expect(await amounts(card)).toEqual({ charges: [], payments: [], scheduled: ['100.10', '200.20'], debt: '1000.00' })
    expect(await prisma.fortnight.count({ where: { user_id: card.userId } })).toBe(0)
  })

  it('honours the commit options per kind', async () => {
    const card = await newCard()
    const text = departamental([
      { day: '15/02', text: 'COMPRA DEMO', amount: '45.00' },
      { day: '16/02', text: 'PAGO DEMO', amount: '100.00' },
    ])
    await importText(card, 'CA_DEPARTAMENTAL', text, {
      commitOptions: { import_charges: false, adjust_wallet_debt: false },
    })
    expect(await amounts(card)).toEqual({ charges: [], payments: ['100.00'], scheduled: [], debt: '1000.00' })
    const [payment] = await prisma.creditCardPayment.findMany({ where: { credit_card_wallet_id: card.cardId } })
    expect(payment!.adjusts_debt).toBe(false)
  })

  const manyLines = (n: number) =>
    departamental(
      Array.from({ length: n }, (_, i) => ({
        day: `${String(12 + (i % 16)).padStart(2, '0')}/02`,
        text: `${i % 5 === 0 ? 'PAGO' : 'COMPRA'} DEMO ${i}`,
        amount: `${10 + i}.${String(i % 100).padStart(2, '0')}`,
      })),
    )

  it('300 lines need no more queries than 30, and rollback removes every purchase', async () => {
    const query = vi.spyOn(Client.prototype, 'query')
    const count = async (n: number) => {
      const card = await newCard()
      query.mockClear()
      const result = await importText(card, 'CA_DEPARTAMENTAL', manyLines(n))
      const queries = query.mock.calls.length
      expect(result).toMatchObject({ expensesCreated: n * 0.8, paymentsCreated: n * 0.2, duplicatesSkipped: 0 })
      return { card, result, queries }
    }
    const small = await count(30)
    const large = await count(300)
    query.mockRestore()
    expect(small.queries).toBeGreaterThan(0)
    expect(large.queries).toBe(small.queries)

    const again = await importText(large.card, 'CA_DEPARTAMENTAL', manyLines(300))
    expect(again).toMatchObject({ expensesCreated: 0, paymentsCreated: 0, duplicatesSkipped: 300 })

    const before = await amounts(large.card)
    const charged = before.charges.reduce((sum, a) => sum + Number(a), 0)
    const { rollbackCreditCardStatementImport } = await import(
      '@/lib/server/credit-card-statement/rollback-statement-import.service'
    )
    const undone = await asSystem(() =>
      rollbackCreditCardStatementImport({
        creditCardWalletId: large.card.cardId,
        importId: large.result.importId,
        ownerFilter: { user_id: large.card.userId, house_id: null },
      }),
    )
    expect(undone.expensesRemoved).toBe(240)
    const after = await amounts(large.card)
    expect(after.charges).toEqual([])
    expect(after.debt).toBe((Number(before.debt) - charged).toFixed(2))
  })

  it('two imports of the same file at the same time write its lines once', async () => {
    const card = await newCard()
    const results = await Promise.all([1, 2].map(() => importText(card, 'CA_DEPARTAMENTAL', manyLines(40))))
    expect(results.map((r) => r.duplicatesSkipped).sort((a, b) => a - b)).toEqual([0, 40])
    const rows = await amounts(card)
    expect([rows.charges.length, rows.payments.length]).toEqual([32, 8])
  })

  it('a connection lost while writing leaves nothing behind', async () => {
    const card = await newCard()
    const before = await amounts(card)
    const blocker = await testPool().connect()
    try {
      // Holds the import at its purchase insert, then kills that session.
      await blocker.query('BEGIN')
      await blocker.query('LOCK TABLE "Expense" IN SHARE MODE')
      const failure = importText(card, 'CA_DEPARTAMENTAL', manyLines(40)).then(
        () => null,
        (error: unknown) => error,
      )
      let killed = 0
      while (killed === 0) {
        const { rowCount } = await testPool().query(
          `SELECT pg_terminate_backend(pid) FROM pg_stat_activity
            WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE 'INSERT INTO%"Expense"%'`,
        )
        killed = rowCount ?? 0
      }
      expect(await failure).toBeInstanceOf(Error)
      await blocker.query('ROLLBACK')
    } finally {
      blocker.release()
    }
    expect(await amounts(card)).toEqual(before)
    expect(await prisma.creditCardStatementImport.count({ where: { wallet_id: card.cardId } })).toBe(0)
    expect(await prisma.fortnight.count({ where: { user_id: card.userId } })).toBe(0)
    expect(await importText(card, 'CA_DEPARTAMENTAL', manyLines(40))).toMatchObject({ duplicatesSkipped: 0 })
  })

  it('audits every created row and the card balance once', async () => {
    const card = await newCard()
    const client = await testPool().connect()
    try {
      const { rows } = await client.query<{ id: string }>(`SELECT coalesce(max(id), 0)::text AS id FROM "AuditLog"`)
      await importText(card, 'CA_DEPARTAMENTAL', manyLines(10))
      const audited = await auditRowsSince(client, rows[0]!.id)
      const count = (type: string) => audited.filter((r) => r.entity_type === type).length
      expect([count('Expense'), count('CreditCardPayment'), count('Wallet')]).toEqual([8, 2, 1])
      expect(new Set(audited.map((r) => r.batch_id)).size).toBe(1)
      const wallet = audited.find((r) => r.entity_type === 'Wallet')!
      expect(Number(wallet.before!.amount)).toBe(1000)
      expect(Number(wallet.after!.amount).toFixed(2)).toBe((await amounts(card)).debt)
    } finally {
      client.release()
    }
  })

  it('commits the rows, the synced balance and the summary in one transaction', async () => {
    const card = await newCard()
    const client = await testPool().connect()
    try {
      const { rows } = await client.query<{ id: string }>(`SELECT coalesce(max(id), 0)::text AS id FROM "AuditLog"`)
      const text = manyLines(10).replace('TARJETA TITULAR', 'Saldo Total: $ 1,234.56\nTARJETA TITULAR')
      const result = await importText(card, 'CA_DEPARTAMENTAL', text)
      expect((await amounts(card)).debt).toBe('1234.56')
      const saved = await prisma.creditCardStatementImport.findUniqueOrThrow({ where: { id: result.importId } })
      expect(saved.parse_warnings).toEqual(result.warnings)
      expect(result.warnings.at(-2)).toContain('MXN 1234.56')
      expect(result.warnings.at(-1)).toContain('Resumen: 8 gasto(s), 2 pago(s)')
      const audited = await auditRowsSince(client, rows[0]!.id)
      const written = audited.filter((r) => r.entity_type !== 'Category')
      expect(new Set(written.map((r) => r.txid)).size).toBe(1)
    } finally {
      client.release()
    }
  })
})
